// The driver rows themselves: the list, one driver, a change of details, and erasure on request.
import type {
  Driver,
  DriverDetail,
  DriverList,
  DriverRow as DriverListRow,
} from '@routly/contract';
import { DRIVER_STATUS } from '@routly/contract';
import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  gte,
  ilike,
  inArray,
  isNull,
  lt,
  lte,
  or,
  type SQL,
} from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { columns, db } from '../../db/client.js';
import {
  type DriverRow,
  driver,
  driverAssignment,
  driverGroup,
  driverGroupMember,
  driverIdent,
  vehicle,
} from '../../db/schema.js';
import { newId } from '../../infra/id.js';
import { sourceRank } from './assignments.js';
import { groupsOfDrivers } from './groups.js';
import { identOut } from './idents.js';
import { dayField, type Refusal, refused } from './input.js';

/// What an erased driver is called from then on, in every list and history that names them.
export const ERASED_NAME = 'Erased driver';

export const driverOut = (row: DriverRow): Driver => ({
  id: row.id,
  name: row.name,
  employeeNumber: row.employeeNumber,
  status: row.status,
  trackingSince: row.trackingSince,
  erasedAt: row.erasedAt?.toISOString() ?? null,
  createdAt: row.createdAt.toISOString(),
});

/// A name or an employee number without its outer spaces; '' and null both mean none.
function textOf(raw: unknown, what: string, required: boolean): string | null | Refusal {
  if (raw === null || raw === undefined || raw === '') {
    return required ? { error: `a driver needs a ${what}` } : null;
  }
  if (typeof raw !== 'string') return { error: `${what} must be text` };
  const text = raw.trim();
  if (!text) return required ? { error: `a driver needs a ${what}` } : null;
  if (text.length > limits.text.longestName)
    return { error: `${what} is at most ${limits.text.longestName} characters` };
  return text;
}

/// The vehicle each driver is assigned to now: an assignment that has begun and not ended, the
/// most trusted source first (`ASSIGNMENT_SOURCES` order), then the latest to begin.
async function currentOf(ids: string[]): Promise<Map<string, DriverListRow['current']>> {
  const found = new Map<string, DriverListRow['current']>();
  if (ids.length === 0) return found;
  const rows = await db
    .select({
      driverId: driverAssignment.driverId,
      vehicleId: driverAssignment.vehicleId,
      vehicleName: vehicle.name,
    })
    .from(driverAssignment)
    .innerJoin(vehicle, eq(vehicle.id, driverAssignment.vehicleId))
    .where(
      and(
        inArray(driverAssignment.driverId, ids),
        lte(driverAssignment.beganAt, new Date()),
        isNull(driverAssignment.endedAt),
      ),
    )
    .orderBy(sourceRank, desc(driverAssignment.beganAt));
  for (const row of rows)
    if (!found.has(row.driverId))
      found.set(row.driverId, { vehicleId: row.vehicleId, vehicleName: row.vehicleName });
  return found;
}

/** A page of drivers by name, narrowed by text, status and one group's current live members. */
export async function listDrivers(query: {
  q?: string;
  status?: string;
  groupId?: string;
  offset: number;
  limit: number;
}): Promise<Omit<DriverList, 'page' | 'pageSize'> | Refusal> {
  const where: SQL[] = [];
  if (query.status !== undefined && query.status !== '') {
    if (!(DRIVER_STATUS as readonly string[]).includes(query.status))
      return { error: `status is one of ${DRIVER_STATUS.join(', ')}` };
    where.push(eq(driver.status, query.status as Driver['status']));
  }
  if (query.groupId) {
    const exists = (
      await db
        .select({ id: driverGroup.id })
        .from(driverGroup)
        .where(eq(driverGroup.id, query.groupId))
    )[0];
    if (!exists) return { error: 'no such driver group' };
    where.push(eq(driver.status, 'active'), isNull(driver.erasedAt));
    where.push(
      inArray(
        driver.id,
        db
          .select({ id: driverGroupMember.driverId })
          .from(driverGroupMember)
          .where(eq(driverGroupMember.groupId, query.groupId)),
      ),
    );
  }
  const q = query.q?.trim();
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    where.push(or(ilike(driver.name, like), ilike(driver.employeeNumber, like)) as SQL);
  }
  const filter = where.length > 0 ? and(...where) : undefined;
  const [rows, total] = await Promise.all([
    db
      .select(columns(driver))
      .from(driver)
      .where(filter)
      .orderBy(asc(driver.name), asc(driver.id))
      .offset(query.offset)
      .limit(query.limit),
    db.select({ n: count() }).from(driver).where(filter),
  ]);
  const [current, groups] = await Promise.all([
    currentOf(rows.map((row) => row.id)),
    groupsOfDrivers(rows.map((row) => row.id)),
  ]);
  return {
    drivers: rows.map((row) => ({
      driver: driverOut(row),
      current: current.get(row.id) ?? null,
      groups: groups.get(row.id) ?? [],
    })),
    total: total[0]?.n ?? 0,
  };
}

export async function driverExists(id: string): Promise<boolean> {
  return (
    (await db.select({ id: driver.id }).from(driver).where(eq(driver.id, id)))[0] !== undefined
  );
}

async function rowOf(id: string): Promise<DriverRow | undefined> {
  return (await db.select(columns(driver)).from(driver).where(eq(driver.id, id)))[0];
}

/** One driver with their idents; undefined when there is none. */
export async function getDriver(id: string): Promise<DriverDetail | undefined> {
  const row = await rowOf(id);
  if (!row) return undefined;
  const idents = await db
    .select(columns(driverIdent))
    .from(driverIdent)
    .where(eq(driverIdent.driverId, id));
  /// Current ones first, then the ended ones newest first.
  idents.sort((a, b) =>
    a.validTo === null || b.validTo === null
      ? Number(a.validTo !== null) - Number(b.validTo !== null)
      : b.validTo.getTime() - a.validTo.getTime(),
  );
  return {
    driver: driverOut(row),
    current: (await currentOf([id])).get(id) ?? null,
    groups: (await groupsOfDrivers([id])).get(id) ?? [],
    idents: idents.map(identOut),
  };
}

const ERASED_DETAILS = 'this driver was erased; their details stay blank';

type Input = {
  name?: unknown;
  employeeNumber?: unknown;
  status?: unknown;
  trackingSince?: unknown;
};

export async function createDriver(input: Input): Promise<Driver | Refusal> {
  const name = textOf(input.name, 'name', true);
  if (refused(name)) return name;
  const employeeNumber = textOf(input.employeeNumber, 'employee number', false);
  if (refused(employeeNumber)) return employeeNumber;
  const trackingSince = dayField(input.trackingSince, 'trackingSince');
  if (refused(trackingSince)) return trackingSince;
  const [row] = await db
    .insert(driver)
    .values({ id: newId(), name: name as string, employeeNumber, trackingSince })
    .returning();
  return driverOut(row as DriverRow);
}

/** The changed driver, a refusal, or undefined when there is none. An erased driver keeps the
 * placeholder: details are not typed back in after an erasure. */
export async function updateDriver(
  id: string,
  input: Input,
): Promise<Driver | Refusal | undefined> {
  const row = await rowOf(id);
  if (!row) return undefined;
  const set: Partial<DriverRow> = {};
  if (input.name !== undefined || input.employeeNumber !== undefined) {
    if (row.erasedAt) return { error: ERASED_DETAILS };
  }
  if (input.name !== undefined) {
    const name = textOf(input.name, 'name', true);
    if (refused(name)) return name;
    set.name = name as string;
  }
  if (input.employeeNumber !== undefined) {
    const employeeNumber = textOf(input.employeeNumber, 'employee number', false);
    if (refused(employeeNumber)) return employeeNumber;
    set.employeeNumber = employeeNumber;
  }
  if (input.status !== undefined) {
    if (!(DRIVER_STATUS as readonly unknown[]).includes(input.status))
      return { error: `status is one of ${DRIVER_STATUS.join(', ')}` };
    set.status = input.status as Driver['status'];
  }
  if (input.trackingSince !== undefined) {
    const trackingSince = dayField(input.trackingSince, 'trackingSince');
    if (refused(trackingSince)) return trackingSince;
    set.trackingSince = trackingSince;
  }
  if (Object.keys(set).length === 0)
    return { error: 'send a name, employeeNumber, status or trackingSince' };
  // Details are written only while the driver is not erased, checked by the write itself: an
  // erasure between the read above and this update would otherwise have its blanks typed over.
  const details = set.name !== undefined || set.employeeNumber !== undefined;
  const [changed] = await db
    .update(driver)
    .set(set)
    .where(details ? and(eq(driver.id, id), isNull(driver.erasedAt)) : eq(driver.id, id))
    .returning();
  if (!changed) return details ? { error: ERASED_DETAILS } : undefined;
  return driverOut(changed as DriverRow);
}

/**
 * Erasure on request: the name becomes the placeholder, the employee number goes, the driver is
 * marked as left. The row and the assignments stay, so a trip still says someone drove it. Idents
 * go too, since no stored file needs one to be explained. Erasing again changes nothing and keeps
 * the first `erasedAt`.
 */
export async function eraseDriver(id: string): Promise<Driver | undefined> {
  const now = new Date();
  return await db.transaction(async (tx) => {
    const [row] = await tx
      .update(driver)
      .set({ name: ERASED_NAME, employeeNumber: null, status: 'left', erasedAt: now })
      .where(and(eq(driver.id, id), isNull(driver.erasedAt)))
      .returning();
    if (!row) {
      const found = await rowOf(id);
      return found && driverOut(found);
    }
    await tx.delete(driverIdent).where(eq(driverIdent.driverId, id));
    /// An erased driver drives nothing from now on: what was under way ends here, and a span
    /// planned for later goes, since no one is left to drive it.
    await tx
      .update(driverAssignment)
      .set({ endedAt: now })
      .where(
        and(
          eq(driverAssignment.driverId, id),
          lt(driverAssignment.beganAt, now),
          or(isNull(driverAssignment.endedAt), gt(driverAssignment.endedAt, now)),
        ),
      );
    await tx
      .delete(driverAssignment)
      .where(and(eq(driverAssignment.driverId, id), gte(driverAssignment.beganAt, now)));
    return driverOut(row);
  });
}
