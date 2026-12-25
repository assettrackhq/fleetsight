// Current driver-group membership, soft deletion and restoration. There is deliberately no dated
// history: a read means active, non-erased drivers now, and an edit leaves dormant links alone.
import type { DriverGroup, DriverGroupMembership } from '@routly/contract';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { columns, db, type Tx, violatedUnique } from '../../db/client.js';
import { driver, driverGroup, driverGroupMember } from '../../db/schema.js';
import { newId } from '../../infra/id.js';

export class DriverGroupError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 409 = 400,
  ) {
    super(message);
  }
}

type Row = Omit<typeof driverGroup.$inferSelect, 'orgId'>;
const liveDriver = and(eq(driver.status, 'active'), isNull(driver.erasedAt));
const taken = (name: string) =>
  new DriverGroupError(`there is already a live driver group called ${name}`, 409);
const stale = () =>
  new DriverGroupError('this driver group changed since it was read: reload and try again', 409);

function out(row: Row, driverIds: string[]): DriverGroup {
  return {
    id: row.id,
    name: row.name,
    revision: row.revision,
    driverIds,
    createdAt: row.createdAt.toISOString(),
    deletedAt: row.deletedAt?.toISOString() ?? null,
  };
}

async function currentIds(groupId: string, store: Tx | typeof db = db): Promise<string[]> {
  const rows = await store
    .select({ id: driver.id })
    .from(driverGroupMember)
    .innerJoin(driver, eq(driver.id, driverGroupMember.driverId))
    .where(and(eq(driverGroupMember.groupId, groupId), liveDriver))
    .orderBy(asc(driver.name), asc(driver.id));
  return rows.map((row) => row.id);
}

/** Every group and its complete current set, live groups before deleted ones, each by name. */
export async function listDriverGroups(): Promise<DriverGroup[]> {
  const rows = await db.select(columns(driverGroup)).from(driverGroup);
  const members = await db
    .select({ groupId: driverGroupMember.groupId, driverId: driver.id })
    .from(driverGroupMember)
    .innerJoin(driver, eq(driver.id, driverGroupMember.driverId))
    .where(liveDriver)
    .orderBy(asc(driver.name), asc(driver.id));
  return rows
    .sort(
      (a, b) =>
        Number(a.deletedAt !== null) - Number(b.deletedAt !== null) ||
        a.name.localeCompare(b.name) ||
        a.id.localeCompare(b.id),
    )
    .map((row) =>
      out(
        row,
        members.filter((one) => one.groupId === row.id).map((one) => one.driverId),
      ),
    );
}

export async function getDriverGroup(id: string): Promise<DriverGroup | undefined> {
  const row = (
    await db.select(columns(driverGroup)).from(driverGroup).where(eq(driverGroup.id, id))
  )[0];
  return row && out(row, await currentIds(id));
}

/** A driver list's current memberships, including deleted groups so an old link stays legible. */
export async function groupsOfDrivers(
  ids: string[],
): Promise<Map<string, DriverGroupMembership[]>> {
  const found = new Map<string, DriverGroupMembership[]>();
  if (ids.length === 0) return found;
  const rows = await db
    .select({
      driverId: driverGroupMember.driverId,
      id: driverGroup.id,
      name: driverGroup.name,
      deletedAt: driverGroup.deletedAt,
    })
    .from(driverGroupMember)
    .innerJoin(driver, eq(driver.id, driverGroupMember.driverId))
    .innerJoin(driverGroup, eq(driverGroup.id, driverGroupMember.groupId))
    .where(and(inArray(driverGroupMember.driverId, ids), liveDriver))
    .orderBy(asc(driverGroup.name), asc(driverGroup.id));
  for (const row of rows) {
    const membership = {
      id: row.id,
      name: row.name,
      deletedAt: row.deletedAt?.toISOString() ?? null,
    };
    found.set(row.driverId, [...(found.get(row.driverId) ?? []), membership]);
  }
  return found;
}

type Input = { name?: unknown; driverIds?: unknown };

function nameText(raw: unknown): string {
  const name = typeof raw === 'string' ? raw.trim() : '';
  if (!name) throw new DriverGroupError('a driver group needs a name');
  if (name.length > limits.text.longestName)
    throw new DriverGroupError(
      `a driver group's name is at most ${limits.text.longestName} characters`,
    );
  return name;
}

async function checkName(tx: Tx, raw: unknown, except?: string): Promise<string> {
  const name = nameText(raw);
  const rows = await tx
    .select({ id: driverGroup.id, name: driverGroup.name })
    .from(driverGroup)
    .where(isNull(driverGroup.deletedAt));
  if (rows.some((row) => row.id !== except && row.name.toLowerCase() === name.toLowerCase()))
    throw taken(name);
  return name;
}

async function memberIds(tx: Tx, raw: unknown): Promise<string[]> {
  if (!Array.isArray(raw) || !raw.every((id) => typeof id === 'string'))
    throw new DriverGroupError('driverIds must be driver ids');
  const ids = [...new Set(raw as string[])];
  if (ids.length === 0) return ids;
  // Lock these live rows so leaving or erasure cannot race a newly written link.
  const rows = await tx
    .select({ id: driver.id })
    .from(driver)
    .where(and(inArray(driver.id, ids), liveDriver))
    .orderBy(asc(driver.id))
    .for('update');
  const known = new Set(rows.map((row) => row.id));
  const missing = ids.find((id) => !known.has(id));
  if (missing) throw new DriverGroupError(`no current live driver with id ${missing}`);
  return ids;
}

async function setCurrentMembers(tx: Tx, groupId: string, ids: string[]): Promise<void> {
  // Replace only drivers eligible now. A left or erased driver's old link is not current data the
  // picker can show, and must not be silently erased by an edit to the visible membership set.
  await tx
    .delete(driverGroupMember)
    .where(
      and(
        eq(driverGroupMember.groupId, groupId),
        inArray(
          driverGroupMember.driverId,
          tx.select({ id: driver.id }).from(driver).where(liveDriver),
        ),
      ),
    );
  if (ids.length > 0)
    await tx.insert(driverGroupMember).values(ids.map((driverId) => ({ groupId, driverId })));
}

export async function createDriverGroup(input: Input): Promise<DriverGroup> {
  const id = newId();
  try {
    await db.transaction(async (tx) => {
      const name = await checkName(tx, input.name);
      const ids = await memberIds(tx, input.driverIds ?? []);
      await tx.insert(driverGroup).values({ id, name });
      if (ids.length > 0)
        await tx
          .insert(driverGroupMember)
          .values(ids.map((driverId) => ({ groupId: id, driverId })));
    });
  } catch (error) {
    if (violatedUnique(error) !== null) throw taken(nameText(input.name));
    throw error;
  }
  return (await getDriverGroup(id)) as DriverGroup;
}

export async function updateDriverGroup(
  id: string,
  input: Input & { revision?: unknown },
): Promise<DriverGroup | undefined> {
  if (typeof input.revision !== 'number' || !Number.isInteger(input.revision) || input.revision < 1)
    throw new DriverGroupError('a positive revision is required');
  if (input.name === undefined && input.driverIds === undefined)
    throw new DriverGroupError('send a name, driverIds or both');
  try {
    return await db.transaction(async (tx) => {
      const row = (
        await tx
          .select(columns(driverGroup))
          .from(driverGroup)
          .where(eq(driverGroup.id, id))
          .for('update')
      )[0];
      if (!row) return undefined;
      if (row.deletedAt)
        throw new DriverGroupError('this driver group is deleted: restore it before editing', 409);
      if (row.revision !== input.revision) throw stale();
      const name = input.name === undefined ? row.name : await checkName(tx, input.name, id);
      const ids = input.driverIds === undefined ? undefined : await memberIds(tx, input.driverIds);
      await tx
        .update(driverGroup)
        .set({ name, revision: row.revision + 1 })
        .where(eq(driverGroup.id, id));
      if (ids !== undefined) await setCurrentMembers(tx, id, ids);
      return out({ ...row, name, revision: row.revision + 1 }, await currentIds(id, tx));
    });
  } catch (error) {
    if (violatedUnique(error) !== null && input.name !== undefined)
      throw taken(nameText(input.name));
    throw error;
  }
}

async function markDeleted(id: string, revision: unknown, deleted: boolean) {
  if (typeof revision !== 'number' || !Number.isInteger(revision) || revision < 1)
    throw new DriverGroupError('a positive revision is required');
  try {
    return await db.transaction(async (tx) => {
      const row = (
        await tx
          .select(columns(driverGroup))
          .from(driverGroup)
          .where(eq(driverGroup.id, id))
          .for('update')
      )[0];
      if (!row) return undefined;
      if (Boolean(row.deletedAt) === deleted)
        throw new DriverGroupError(
          deleted ? 'this driver group is already deleted' : 'this driver group is not deleted',
          409,
        );
      if (row.revision !== revision) throw stale();
      const name = deleted ? row.name : await checkName(tx, row.name, id);
      const at = deleted ? new Date() : null;
      await tx
        .update(driverGroup)
        .set({ name, deletedAt: at, revision: row.revision + 1 })
        .where(eq(driverGroup.id, id));
      return out(
        { ...row, name, deletedAt: at, revision: row.revision + 1 },
        await currentIds(id, tx),
      );
    });
  } catch (error) {
    if (violatedUnique(error) !== null && !deleted) {
      const row = (
        await db.select({ name: driverGroup.name }).from(driverGroup).where(eq(driverGroup.id, id))
      )[0];
      throw taken(row?.name ?? '');
    }
    throw error;
  }
}

export const deleteDriverGroup = (id: string, revision: unknown) => markDeleted(id, revision, true);
export const restoreDriverGroup = (id: string, revision: unknown) =>
  markDeleted(id, revision, false);
