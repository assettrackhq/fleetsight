// Who drove which vehicle when: the manual assignments a person types, and the read that answers
// "who drove at this moment" for any history.
import {
  ASSIGNMENT_SOURCES,
  type DriverAssignment,
  type DriverAssignments,
} from '@routly/contract';
import { and, asc, count, desc, eq, gt, isNull, lt, lte, ne, or, type SQL, sql } from 'drizzle-orm';
import { columns, db, rowsOf } from '../../db/client.js';
import { driver, driverAssignment, vehicle } from '../../db/schema.js';
import { newId } from '../../infra/id.js';
import { atomically, lockKey } from '../core/index.js';
import { putInTrash } from '../trash/index.js';
import { instantField, type Refusal, refused } from './input.js';
import './trash.js';

/// The live driver's single current assignment is still this vehicle, and the vehicle's current
/// assignment still names that driver by the same precedence. A stale queued display message must
/// not reach the next driver.
export async function driverOwnsVehicle(
  driverId: string,
  vehicleId: string,
  at: Date,
): Promise<boolean> {
  const [row] = await db
    .select({ vehicleId: driverAssignment.vehicleId })
    .from(driverAssignment)
    .innerJoin(driver, eq(driver.id, driverAssignment.driverId))
    .where(
      and(
        eq(driverAssignment.driverId, driverId),
        eq(driver.status, 'active'),
        isNull(driver.erasedAt),
        lte(driverAssignment.beganAt, at),
        or(isNull(driverAssignment.endedAt), gt(driverAssignment.endedAt, at)),
      ),
    )
    .orderBy(sourceRank, desc(driverAssignment.beganAt), asc(driverAssignment.id))
    .limit(1);
  if (row?.vehicleId !== vehicleId) return false;
  const [current] = await db
    .select({ driverId: driverAssignment.driverId })
    .from(driverAssignment)
    .innerJoin(driver, eq(driver.id, driverAssignment.driverId))
    .where(
      and(
        eq(driverAssignment.vehicleId, vehicleId),
        eq(driver.status, 'active'),
        isNull(driver.erasedAt),
        lte(driverAssignment.beganAt, at),
        or(isNull(driverAssignment.endedAt), gt(driverAssignment.endedAt, at)),
      ),
    )
    .orderBy(sourceRank, desc(driverAssignment.beganAt), asc(driverAssignment.id))
    .limit(1);
  return current?.driverId === driverId;
}

/// Rank of an assignment's source in the order of trust, lowest first.
export const sourceRank = sql`array_position(array[${sql.join(
  ASSIGNMENT_SOURCES.map((source) => sql`${source}`),
  sql`, `,
)}]::text[], ${driverAssignment.source})`;

const assignmentColumns = { ...columns(driverAssignment), vehicleName: vehicle.name };

const assignmentOut = (row: {
  id: string;
  driverId: string;
  vehicleId: string;
  vehicleName: string;
  beganAt: Date;
  endedAt: Date | null;
  source: DriverAssignment['source'];
}): DriverAssignment => ({
  id: row.id,
  driverId: row.driverId,
  vehicleId: row.vehicleId,
  vehicleName: row.vehicleName,
  beganAt: row.beganAt.toISOString(),
  endedAt: row.endedAt?.toISOString() ?? null,
  source: row.source,
});

/** A page of the driver's assignments, newest first. */
export async function listAssignments(
  driverId: string,
  page: { offset: number; limit: number },
): Promise<Omit<DriverAssignments, 'page' | 'pageSize'>> {
  const [rows, total] = await Promise.all([
    db
      .select(assignmentColumns)
      .from(driverAssignment)
      .innerJoin(vehicle, eq(vehicle.id, driverAssignment.vehicleId))
      .where(eq(driverAssignment.driverId, driverId))
      .orderBy(desc(driverAssignment.beganAt), desc(driverAssignment.id))
      .offset(page.offset)
      .limit(page.limit),
    db.select({ n: count() }).from(driverAssignment).where(eq(driverAssignment.driverId, driverId)),
  ]);
  return { assignments: rows.map(assignmentOut), total: total[0]?.n ?? 0 };
}

/// The other manual assignment that shares a moment with this span, on the vehicle or of the
/// driver. An open end runs on forever.
async function overlapping(span: {
  driverId: string;
  vehicleId: string;
  beganAt: Date;
  endedAt: Date | null;
  except?: string;
}): Promise<string | null> {
  const conditions: SQL[] = [
    eq(driverAssignment.source, 'manual'),
    or(
      eq(driverAssignment.vehicleId, span.vehicleId),
      eq(driverAssignment.driverId, span.driverId),
    ) as SQL,
    or(isNull(driverAssignment.endedAt), gt(driverAssignment.endedAt, span.beganAt)) as SQL,
  ];
  if (span.endedAt) conditions.push(lt(driverAssignment.beganAt, span.endedAt));
  if (span.except) conditions.push(ne(driverAssignment.id, span.except));
  const [hit] = await db
    .select({
      vehicleId: driverAssignment.vehicleId,
      vehicleName: vehicle.name,
      driverName: driver.name,
      beganAt: driverAssignment.beganAt,
    })
    .from(driverAssignment)
    .innerJoin(vehicle, eq(vehicle.id, driverAssignment.vehicleId))
    .innerJoin(driver, eq(driver.id, driverAssignment.driverId))
    .where(and(...conditions))
    .limit(1);
  if (!hit) return null;
  return hit.vehicleId === span.vehicleId
    ? `${hit.vehicleName} is assigned to ${hit.driverName} from ${hit.beganAt.toISOString()}`
    : `this driver is assigned to ${hit.vehicleName} from ${hit.beganAt.toISOString()}`;
}

/// Two writes for one vehicle or one driver would both pass the overlap check before either lands.
/// The keys are taken in one order, so two requests never wait on each other.
async function lockSpan(driverId: string, vehicleId: string): Promise<void> {
  for (const key of [`assign-driver:${driverId}`, `assign-vehicle:${vehicleId}`].sort())
    await lockKey(key);
}

/** The new manual assignment, a refusal, or undefined when there is no such driver. */
const ERASED = 'this driver was erased; their assignments stay as they were';

const ownerOf = async (driverId: string) =>
  (await db.select({ erasedAt: driver.erasedAt }).from(driver).where(eq(driver.id, driverId)))[0];

/// Asked again inside the write's transaction with the driver's row locked: an erasure that
/// committed after the first look would otherwise be followed by a span it was meant to end.
const erasedMeanwhile = async (driverId: string) =>
  Boolean(
    (
      await db
        .select({ erasedAt: driver.erasedAt })
        .from(driver)
        .where(eq(driver.id, driverId))
        .for('update')
    )[0]?.erasedAt,
  );

export async function assign(
  driverId: string,
  input: { vehicleId?: unknown; beganAt?: unknown; endedAt?: unknown },
  by: string | null,
): Promise<DriverAssignment | Refusal | undefined> {
  const owner = await ownerOf(driverId);
  if (!owner) return undefined;
  if (owner.erasedAt) return { error: ERASED };
  if (typeof input.vehicleId !== 'string') return { error: 'an assignment needs a vehicleId' };
  const vehicleId = input.vehicleId;
  const [unit] = await db
    .select({ name: vehicle.name })
    .from(vehicle)
    .where(eq(vehicle.id, vehicleId));
  if (!unit) return { error: `no vehicle ${vehicleId}` };
  const beganAt = instantField(input.beganAt, 'beganAt');
  if (refused(beganAt)) return beganAt;
  const endedAt =
    input.endedAt === undefined || input.endedAt === null
      ? null
      : instantField(input.endedAt, 'endedAt');
  if (refused(endedAt)) return endedAt;
  if (endedAt && endedAt <= beganAt) return { error: 'endedAt must be after beganAt' };
  return atomically(async () => {
    if (await erasedMeanwhile(driverId)) return { error: ERASED };
    await lockSpan(driverId, vehicleId);
    const clash = await overlapping({ driverId, vehicleId, beganAt, endedAt });
    if (clash) return { error: clash };
    const [row] = await db
      .insert(driverAssignment)
      .values({
        id: newId(),
        driverId,
        vehicleId,
        beganAt,
        endedAt,
        source: 'manual',
        createdBy: by,
      })
      .returning();
    return assignmentOut({
      ...(row as typeof driverAssignment.$inferSelect),
      vehicleName: unit.name,
    });
  });
}

async function manualOf(driverId: string, id: string) {
  const [row] = await db
    .select(assignmentColumns)
    .from(driverAssignment)
    .innerJoin(vehicle, eq(vehicle.id, driverAssignment.vehicleId))
    .where(and(eq(driverAssignment.id, id), eq(driverAssignment.driverId, driverId)));
  return row;
}

/** The corrected assignment, a refusal, or undefined when there is none. Only a manual assignment
 * is changed by hand: one read from a card or a key is evidence and stays as it was read. */
export async function updateAssignment(
  driverId: string,
  id: string,
  input: { beganAt?: unknown; endedAt?: unknown },
): Promise<DriverAssignment | Refusal | undefined> {
  const row = await manualOf(driverId, id);
  if (!row) return undefined;
  if (row.source !== 'manual')
    return { error: `an assignment from ${row.source} is not changed by hand` };
  if ((await ownerOf(driverId))?.erasedAt) return { error: ERASED };
  if (input.beganAt === undefined && input.endedAt === undefined)
    return { error: 'send beganAt or endedAt' };
  const beganAt =
    input.beganAt === undefined ? row.beganAt : instantField(input.beganAt, 'beganAt');
  if (refused(beganAt)) return beganAt;
  const endedAt =
    input.endedAt === undefined
      ? row.endedAt
      : input.endedAt === null
        ? null
        : instantField(input.endedAt, 'endedAt');
  if (refused(endedAt)) return endedAt;
  if (endedAt && endedAt <= beganAt) return { error: 'endedAt must be after beganAt' };
  return atomically(async () => {
    if (await erasedMeanwhile(driverId)) return { error: ERASED };
    await lockSpan(driverId, row.vehicleId);
    const clash = await overlapping({
      driverId,
      vehicleId: row.vehicleId,
      beganAt,
      endedAt,
      except: id,
    });
    if (clash) return { error: clash };
    await db.update(driverAssignment).set({ beganAt, endedAt }).where(eq(driverAssignment.id, id));
    return assignmentOut({ ...row, beganAt, endedAt });
  });
}

/** True when the manual assignment goes to the trash for `FS_TRASH_DAYS` days, a refusal for any
 * other source, undefined when there is none. */
export async function deleteAssignment(
  driverId: string,
  id: string,
  by: { id: string | null; name: string } = { id: null, name: '' },
): Promise<true | Refusal | undefined> {
  const row = await manualOf(driverId, id);
  if (!row) return undefined;
  if (row.source !== 'manual')
    return { error: `an assignment from ${row.source} is not removed by hand` };
  await putInTrash('driver_assignment', id, by);
  return true;
}

/**
 * Who drove the vehicle at each moment, keyed by the moment's ISO string; a moment nobody was
 * assigned at is absent. Where sources disagree the most trusted one answers (`ASSIGNMENT_SOURCES`
 * order), and within one source the latest to begin.
 */
export async function driversAt(
  vehicleId: string,
  moments: Date[],
): Promise<Map<string, { id: string; name: string }>> {
  const found = new Map<string, { id: string; name: string }>();
  if (moments.length === 0) return found;
  const times = [...new Set(moments.map((at) => at.toISOString()))];
  const rows = await rowsOf<{ at: Date | string; id: string; name: string }>(sql`
      select m.at, d.id, d.name
      from unnest(array[${sql.join(
        times.map((at) => sql`${at}::timestamptz`),
        sql`, `,
      )}]) as m(at)
      cross join lateral (
        select a.driver_id
        from driver_assignment a
        where a.vehicle_id = ${vehicleId}
          and a.began_at <= m.at
          and (a.ended_at is null or a.ended_at > m.at)
        order by array_position(array[${sql.join(
          ASSIGNMENT_SOURCES.map((source) => sql`${source}`),
          sql`, `,
        )}]::text[], a.source), a.began_at desc
        limit 1
      ) pick
      join driver d on d.id = pick.driver_id`);
  for (const row of rows) found.set(new Date(row.at).toISOString(), { id: row.id, name: row.name });
  return found;
}
