// Unit groups: named sets of units, a unit in as many as it likes. A scope names groups by id and
// is read as their members on the day, so a saved screen follows a group as it changes.
import './trash.js';
import type { UnitGroup } from '@routly/contract';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { columns, db, type Tx, violatedUnique } from '../../db/client.js';
import { unitGroup, unitGroupMember, vehicle } from '../../db/schema.js';
import { newId } from '../../infra/id.js';
import { putInTrash } from '../trash/index.js';
import { regroupZones, strikeGroup } from '../zones/index.js';

export type { UnitGroup };

/** Every group by name, each with its members in fleet order. */
export async function listUnitGroups(): Promise<UnitGroup[]> {
  const groups = await db.select(columns(unitGroup)).from(unitGroup).orderBy(asc(unitGroup.name));
  const members = await db
    .select({ groupId: unitGroupMember.groupId, unitId: unitGroupMember.unitId })
    .from(unitGroupMember)
    .innerJoin(vehicle, eq(vehicle.id, unitGroupMember.unitId))
    .orderBy(asc(vehicle.name));
  return groups.map((group) => ({
    id: group.id,
    name: group.name,
    unitIds: members.filter((one) => one.groupId === group.id).map((one) => one.unitId),
    createdAt: group.createdAt.toISOString(),
  }));
}

/** The groups each of these units is in; a unit in none is absent. */
export async function groupsOf(unitIds: string[]): Promise<Map<string, string[]>> {
  const found = new Map<string, string[]>();
  if (unitIds.length === 0) return found;
  for (const row of await db
    .select({ groupId: unitGroupMember.groupId, unitId: unitGroupMember.unitId })
    .from(unitGroupMember)
    .where(inArray(unitGroupMember.unitId, unitIds))) {
    found.set(row.unitId, [...(found.get(row.unitId) ?? []), row.groupId]);
  }
  return found;
}

export const getUnitGroup = async (id: string): Promise<UnitGroup | undefined> =>
  (await listUnitGroups()).find((group) => group.id === id);

/**
 * The units a scope means: `unitIds` with the members of `groupIds` joined on. Undefined is every
 * unit, which is what nothing named means, and so is naming only groups that are gone. A group that
 * is there and empty means no units: a screen scoped to an empty group shows nothing, not the fleet.
 */
export async function scopeIds(
  unitIds: string[] = [],
  groupIds: string[] = [],
): Promise<string[] | undefined> {
  if (groupIds.length === 0) return unitIds.length > 0 ? unitIds : undefined;
  const known = await db
    .select({ id: unitGroup.id })
    .from(unitGroup)
    .where(inArray(unitGroup.id, groupIds));
  if (known.length === 0) return unitIds.length > 0 ? unitIds : undefined;
  const members = await db
    .select({ unitId: unitGroupMember.unitId })
    .from(unitGroupMember)
    .where(
      inArray(
        unitGroupMember.groupId,
        known.map((one) => one.id),
      ),
    );
  return [...new Set([...unitIds, ...members.map((one) => one.unitId)])];
}

type Input = { name?: unknown; unitIds?: unknown };

/// The name without its outer spaces, or the refusal. Unique regardless of case, because a report grouped by
/// group prints the name and two groups under one name would be one row.
async function nameOf(raw: unknown, except?: string): Promise<string | { error: string }> {
  const name = typeof raw === 'string' ? raw.trim() : '';
  if (name.length > limits.text.longestName)
    return { error: `a group's name is at most ${limits.text.longestName} characters` };
  if (!name) return { error: 'a group needs a name' };
  const isTaken = (
    await db.select({ id: unitGroup.id, name: unitGroup.name }).from(unitGroup)
  ).some((one) => one.id !== except && one.name.toLowerCase() === name.toLowerCase());
  return isTaken ? taken(name) : name;
}

/// The members as asked, each a unit this install has, or the refusal naming the first that is not.
async function membersOf(raw: unknown): Promise<string[] | { error: string }> {
  if (!Array.isArray(raw) || !raw.every((id) => typeof id === 'string'))
    return { error: 'unitIds must be unit ids' };
  const ids = [...new Set(raw as string[])];
  if (ids.length === 0) return [];
  const found = new Set(
    (await db.select({ id: vehicle.id }).from(vehicle).where(inArray(vehicle.id, ids))).map(
      (one) => one.id,
    ),
  );
  const missing = ids.find((id) => !found.has(id));
  return missing ? { error: `no unit with id ${missing}` } : ids;
}

/** Replaces the members, and answers the units that joined or left. */
async function setMembers(tx: Tx, groupId: string, unitIds: string[]): Promise<string[]> {
  const before = (
    await tx
      .delete(unitGroupMember)
      .where(eq(unitGroupMember.groupId, groupId))
      .returning({ unitId: unitGroupMember.unitId })
  ).map((one) => one.unitId);
  if (unitIds.length > 0)
    await tx.insert(unitGroupMember).values(unitIds.map((unitId) => ({ groupId, unitId })));
  const now = new Set(unitIds);
  const was = new Set(before);
  return [...before.filter((id) => !now.has(id)), ...unitIds.filter((id) => !was.has(id))];
}

const taken = (name: string) => ({ error: `there is already a group called ${name}` });

export async function createUnitGroup(input: Input): Promise<UnitGroup | { error: string }> {
  const name = await nameOf(input.name);
  if (typeof name !== 'string') return name;
  const members = await membersOf(input.unitIds ?? []);
  if ('error' in members) return members;
  const id = newId();
  // The name check above reads before it writes; the unique index is what holds under a race.
  const made = await db.transaction(async (tx) => {
    const row = (
      await tx
        .insert(unitGroup)
        .values({ id, name })
        .onConflictDoNothing()
        .returning({ id: unitGroup.id })
    )[0];
    if (row) await setMembers(tx, id, members);
    return row;
  });
  return made ? ((await getUnitGroup(id)) as UnitGroup) : taken(name);
}

/** A rename, a new member list, or both; undefined when there is no such group. */
export async function updateUnitGroup(
  id: string,
  input: Input,
): Promise<UnitGroup | { error: string } | undefined> {
  if (!(await db.select(columns(unitGroup)).from(unitGroup).where(eq(unitGroup.id, id)))[0])
    return undefined;
  if (input.name === undefined && input.unitIds === undefined)
    return { error: 'send a name, unitIds or both' };
  const name = input.name === undefined ? undefined : await nameOf(input.name, id);
  if (name !== undefined && typeof name !== 'string') return name;
  const members = input.unitIds === undefined ? undefined : await membersOf(input.unitIds);
  if (members !== undefined && 'error' in members) return members;
  let moved: string[] = [];
  try {
    const found = await db.transaction(async (tx) => {
      // Two member lists sent at once would each delete the old members and insert their own,
      // the second insert then failing on the first one's rows; the row lock puts them in turn.
      const held = await tx
        .select({ id: unitGroup.id })
        .from(unitGroup)
        .where(eq(unitGroup.id, id))
        .for('update');
      if (held.length === 0) return false;
      if (name !== undefined) await tx.update(unitGroup).set({ name }).where(eq(unitGroup.id, id));
      if (members !== undefined) moved = await setMembers(tx, id, members);
      return true;
    });
    if (!found) return undefined;
  } catch (error) {
    if (name !== undefined && violatedUnique(error) !== null) return taken(name);
    throw error;
  }
  await regroupZones(id, moved);
  return await getUnitGroup(id);
}

/**
 * Puts one unit in a group or takes it out, touching no other member, so two people changing the
 * same group at once keep both changes. `record` runs with the group as it then stands, only when
 * something changed and before it is committed, so no change is kept without its record. Undefined
 * when there is no such group or unit.
 */
export async function setUnitInGroup(
  id: string,
  unitId: string,
  on: boolean,
  record: (group: UnitGroup) => Promise<void>,
): Promise<UnitGroup | undefined> {
  const changed = await db.transaction(async (tx) => {
    // The same row lock as a new member list takes, so neither writes over the other.
    const group = await tx
      .select({ id: unitGroup.id })
      .from(unitGroup)
      .where(eq(unitGroup.id, id))
      .for('update');
    // Held until the row names it, so a unit deleted meanwhile is a 404 and not a broken key.
    const unit = await tx
      .select({ id: vehicle.id })
      .from(vehicle)
      .where(eq(vehicle.id, unitId))
      .for('key share');
    if (group.length === 0 || unit.length === 0) return undefined;
    const rows = on
      ? await tx
          .insert(unitGroupMember)
          .values({ groupId: id, unitId })
          .onConflictDoNothing()
          .returning({ unitId: unitGroupMember.unitId })
      : await tx
          .delete(unitGroupMember)
          .where(and(eq(unitGroupMember.groupId, id), eq(unitGroupMember.unitId, unitId)))
          .returning({ unitId: unitGroupMember.unitId });
    if (rows.length > 0) await record((await getUnitGroup(id)) as UnitGroup);
    return rows.length > 0;
  });
  if (changed) await regroupZones(id, [unitId]);
  return changed === undefined ? undefined : await getUnitGroup(id);
}

/** The group that went, a refusal, or undefined when there was none. Its units stay. */
export async function deleteUnitGroup(
  id: string,
  by: { id: string | null; name: string } = { id: null, name: '' },
): Promise<UnitGroup | { error: string } | undefined> {
  const found = await getUnitGroup(id);
  if (!found) return undefined;
  const after = await db.transaction(async (tx) => {
    const struck = await strikeGroup(tx, id, found.unitIds);
    if (typeof struck === 'function') await putInTrash('unit_group', id, by);
    return struck;
  });
  if (typeof after !== 'function') return after;
  await after();
  return found;
}
