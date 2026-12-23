// Zone groups: named sets of zones, a zone in as many as it likes. Membership is a label only: it
// changes no visit, so nothing is recomputed when it changes.
import './trash.js';
import type { ZoneGroup } from '@routly/contract';
import { asc, eq, inArray } from 'drizzle-orm';
import { ALL, serially } from '../../adapters/engine/index.js';
import { limits } from '../../config/limits.js';
import { columns, db, type Tx, violatedUnique } from '../../db/client.js';
import { zone, zoneGroup, zoneGroupZone } from '../../db/schema.js';
import { newId } from '../../infra/id.js';
import { putInTrash } from '../trash/index.js';

/** Every group by name, each with its zones by name. */
export async function listZoneGroups(): Promise<ZoneGroup[]> {
  const groups = await db.select(columns(zoneGroup)).from(zoneGroup).orderBy(asc(zoneGroup.name));
  const members = await db
    .select({ groupId: zoneGroupZone.groupId, zoneId: zoneGroupZone.zoneId })
    .from(zoneGroupZone)
    .innerJoin(zone, eq(zone.id, zoneGroupZone.zoneId))
    .orderBy(asc(zone.name));
  return groups.map((group) => ({
    id: group.id,
    name: group.name,
    zoneIds: members.filter((one) => one.groupId === group.id).map((one) => one.zoneId),
    createdAt: group.createdAt.toISOString(),
  }));
}

/** The groups each zone is in, by the group's name; a zone in none is absent. */
export async function zoneGroupsOf(): Promise<Map<string, string[]>> {
  const found = new Map<string, string[]>();
  for (const row of await db
    .select({ groupId: zoneGroupZone.groupId, zoneId: zoneGroupZone.zoneId })
    .from(zoneGroupZone)
    .innerJoin(zoneGroup, eq(zoneGroup.id, zoneGroupZone.groupId))
    .orderBy(asc(zoneGroup.name)))
    found.set(row.zoneId, [...(found.get(row.zoneId) ?? []), row.groupId]);
  return found;
}

export const getZoneGroup = async (id: string): Promise<ZoneGroup | undefined> =>
  (await listZoneGroups()).find((group) => group.id === id);

/// The ids as asked, each one in `table`, or the refusal naming the first that is not.
async function known(
  raw: unknown,
  table: typeof zone | typeof zoneGroup,
  what: string,
): Promise<string[] | { error: string }> {
  if (!Array.isArray(raw) || !raw.every((id) => typeof id === 'string'))
    return { error: `${what} ids must be strings` };
  const ids = [...new Set(raw as string[])];
  if (ids.length === 0) return [];
  const found = new Set(
    (await db.select({ id: table.id }).from(table).where(inArray(table.id, ids))).map(
      (one) => one.id,
    ),
  );
  const missing = ids.find((id) => !found.has(id));
  return missing ? { error: `no ${what} with id ${missing}` } : ids;
}

/** The zone group ids a zone body names, each one that exists, or the refusal. */
export const zoneGroupIds = (raw: unknown) => known(raw, zoneGroup, 'zone group');

/** Puts a zone in exactly these groups, inside the transaction that saves it. */
export async function setZoneGroups(tx: Tx, zoneId: string, groupIds: string[]): Promise<void> {
  await tx.delete(zoneGroupZone).where(eq(zoneGroupZone.zoneId, zoneId));
  if (groupIds.length > 0)
    await tx.insert(zoneGroupZone).values(groupIds.map((groupId) => ({ groupId, zoneId })));
}

async function setZones(tx: Tx, groupId: string, zoneIds: string[]): Promise<void> {
  await tx.delete(zoneGroupZone).where(eq(zoneGroupZone.groupId, groupId));
  if (zoneIds.length > 0)
    await tx.insert(zoneGroupZone).values(zoneIds.map((zoneId) => ({ groupId, zoneId })));
}

type Input = { name?: unknown; zoneIds?: unknown };

const taken = (name: string) => ({ error: `there is already a zone group called ${name}` });

/// The name without its outer spaces, or the refusal. Unique regardless of case, as a unit group's is.
async function nameOf(raw: unknown, except?: string): Promise<string | { error: string }> {
  const name = typeof raw === 'string' ? raw.trim() : '';
  if (name.length > limits.text.longestName)
    return { error: `a zone group's name is at most ${limits.text.longestName} characters` };
  if (!name) return { error: 'a zone group needs a name' };
  const isTaken = (
    await db.select({ id: zoneGroup.id, name: zoneGroup.name }).from(zoneGroup)
  ).some((one) => one.id !== except && one.name.toLowerCase() === name.toLowerCase());
  return isTaken ? taken(name) : name;
}

export async function createZoneGroup(input: Input): Promise<ZoneGroup | { error: string }> {
  const name = await nameOf(input.name);
  if (typeof name !== 'string') return name;
  const members = await known(input.zoneIds ?? [], zone, 'zone');
  if ('error' in members) return members;
  const id = newId();
  // The name check above reads before it writes; the unique index is what holds under a race.
  const made = await db.transaction(async (tx) => {
    const row = (
      await tx
        .insert(zoneGroup)
        .values({ id, name })
        .onConflictDoNothing()
        .returning({ id: zoneGroup.id })
    )[0];
    if (row) await setZones(tx, id, members);
    return row;
  });
  return made ? ((await getZoneGroup(id)) as ZoneGroup) : taken(name);
}

/** A rename, a new zone list, or both; undefined when there is no such group. */
export async function updateZoneGroup(
  id: string,
  input: Input,
): Promise<ZoneGroup | { error: string } | undefined> {
  if (!(await db.select({ id: zoneGroup.id }).from(zoneGroup).where(eq(zoneGroup.id, id)))[0])
    return undefined;
  if (input.name === undefined && input.zoneIds === undefined)
    return { error: 'send a name, zoneIds or both' };
  const name = input.name === undefined ? undefined : await nameOf(input.name, id);
  if (name !== undefined && typeof name !== 'string') return name;
  const members =
    input.zoneIds === undefined ? undefined : await known(input.zoneIds, zone, 'zone');
  if (members !== undefined && 'error' in members) return members;
  try {
    await db.transaction(async (tx) => {
      if (name !== undefined) await tx.update(zoneGroup).set({ name }).where(eq(zoneGroup.id, id));
      if (members !== undefined) await setZones(tx, id, members);
    });
  } catch (error) {
    if (name !== undefined && violatedUnique(error) !== null) return taken(name);
    throw error;
  }
  return await getZoneGroup(id);
}

/** The group that went, or undefined when there was none. Its zones stay. */
/// The group gone, with each alert it was taken out of in the same transaction.
export async function deleteZoneGroup(
  id: string,
  by: { id: string | null; name: string } = { id: null, name: '' },
): Promise<(ZoneGroup & { forgotten: { id: string; enabled: boolean }[] }) | undefined> {
  const found = await getZoneGroup(id);
  if (!found) return undefined;
  // Loaded here: the alerts module reaches this one through fleet, and a static import is a cycle.
  const { forgetZone } = await import('../alerts/index.js');
  /// In the engine's line: stripping an alert switched off drops engine state a turn would write.
  const forgotten = await serially(ALL, () =>
    db.transaction(async () => {
      await putInTrash('zone_group', id, by);
      return await forgetZone({ groupId: id });
    }),
  );
  return { ...found, forgotten };
}
