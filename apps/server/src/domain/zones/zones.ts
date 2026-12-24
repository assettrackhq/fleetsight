// Zones: places the fleet names. A save replaces the whole zone, and every save or delete has the
// units it covered or covers now recomputed, so their visits match the zones as they are drawn.
import './trash.js';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { type Unit, type Zone, zoneBody } from '@routly/contract';
import { eq, inArray, ne, sql } from 'drizzle-orm';
import { isPointInGeofence } from 'fleet-telematics-engine';
import type { z } from 'zod';
import {
  ALL,
  afterWrite,
  covers,
  geofenceOf,
  groupIdsOf,
  requestReplay,
  serially,
  unitLane,
  zoneRows,
} from '../../adapters/engine/index.js';
import { limits } from '../../config/limits.js';
import { columns, db, type Tx, violatedUnique } from '../../db/client.js';
import { unitGroup, unitGroupMember, vehicle, type ZoneRow, zone } from '../../db/schema.js';
import { putInTrash } from '../trash/index.js';
import { setZoneGroups, zoneGroupIds, zoneGroupsOf } from './groups.js';
import { type Stored, shapeOf, toStored } from './shape.js';
import { openVisits } from './visits.js';

type Refusal = { error: string };

/// The first thing wrong with a body: a path and a sentence, not a zod tree.
const firstIssue = (error: z.ZodError): string => {
  const issue = error.issues[0];
  if (!issue) return 'not a zone';
  const path = issue.path.join('.');
  return path === '' ? issue.message : `${path}: ${issue.message}`;
};

/// How many units are inside each zone now.
async function insideCounts(): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  for (const { zoneId } of await openVisits()) counts.set(zoneId, (counts.get(zoneId) ?? 0) + 1);
  return counts;
}

function zoneOf(
  row: ZoneRow,
  inside: Map<string, number>,
  zoneGroups: Map<string, string[]>,
): Zone {
  return {
    id: row.id,
    name: row.name,
    shape: shapeOf(row),
    colour: row.colour,
    description: row.description,
    unitGroups: row.unitGroups,
    zoneGroups: zoneGroups.get(row.id) ?? [],
    unitsInside: inside.get(row.id) ?? 0,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Every zone by name, each with how many units are inside it now. */
export async function listZones(): Promise<Zone[]> {
  const rows = [...(await zoneRows())].sort((a, b) => a.name.localeCompare(b.name));
  if (rows.length === 0) return [];
  const [inside, zoneGroups] = await Promise.all([insideCounts(), zoneGroupsOf()]);
  return rows.map((row) => zoneOf(row, inside, zoneGroups));
}

export async function getZone(id: string): Promise<Zone | undefined> {
  const row = (await zoneRows()).find((one) => one.id === id);
  return row && zoneOf(row, await insideCounts(), await zoneGroupsOf());
}

/// Whether the zone is kept, without counting who stands in it.
export const zoneExists = async (id: string): Promise<boolean> =>
  (await zoneRows()).some((one) => one.id === id);

const taken = (name: string) => ({ error: `there is already a zone called ${name}` });

/// A body as the row it would save, or the first refusal.
async function draftOf(body: unknown) {
  const parsed = zoneBody.safeParse(body);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const name = parsed.data.name.trim();
  if (name.length === 0 || name.length > limits.text.longestName)
    return { error: `a zone's name is 1 to ${limits.text.longestName} characters` };
  const description = parsed.data.description?.trim() || null;
  if (description && description.length > limits.text.note)
    return { error: `a zone's description is at most ${limits.text.note} characters` };
  const stored = toStored(parsed.data.shape);
  if ('error' in stored) return stored;
  const unitGroups = [...new Set(parsed.data.unitGroups ?? [])];
  if (unitGroups.length > 0) {
    const found = new Set(
      (
        await db
          .select({ id: unitGroup.id })
          .from(unitGroup)
          .where(inArray(unitGroup.id, unitGroups))
      ).map((one) => one.id),
    );
    const missing = unitGroups.find((id) => !found.has(id));
    if (missing) return { error: `no unit group with id ${missing}` };
  }
  const zoneGroups = await zoneGroupIds(parsed.data.zoneGroups ?? []);
  if ('error' in zoneGroups) return zoneGroups;
  const colour = parsed.data.colour.toLowerCase();
  return { row: { ...stored, name, description, colour, unitGroups }, zoneGroups };
}

/// The units a zone naming these groups covers: every unit with an ident when it names none.
async function coveredBy(groups: string[]): Promise<string[]> {
  const units =
    groups.length === 0
      ? await db.select({ id: vehicle.id }).from(vehicle).where(ne(vehicle.ident, ''))
      : await db
          .selectDistinct({ id: unitGroupMember.unitId })
          .from(unitGroupMember)
          .where(inArray(unitGroupMember.groupId, groups));
  return units.map((unit) => unit.id);
}

/**
 * Asks for every unit these group lists cover to be recomputed over all of its stored fixes. The
 * recompute redoes every calculator of the unit, not only visits, since the engine's replay has no
 * way to run one calculator alone.
 */
async function recompute(...groupLists: string[][]): Promise<void> {
  const every = groupLists.find((groups) => groups.length === 0);
  const units = every ?? [...new Set(groupLists.flat())];
  if (units.length === 0 && !every) return;
  await replay(await coveredBy(units));
}

/**
 * What a replaced zone needs recomputed. A new shape changes the visits of every unit it covered or
 * covers; a new scope alone only those of the units that came into it or left it; a new name,
 * colour or description none.
 */
async function recomputeChange(old: ZoneRow, row: Stored & { unitGroups: string[] }) {
  const sameShape =
    old.kind === row.kind &&
    old.centerLat === row.centerLat &&
    old.centerLon === row.centerLon &&
    old.radiusM === row.radiusM &&
    isDeepStrictEqual(old.geometry, row.geometry);
  if (!sameShape) return await recompute(old.unitGroups, row.unitGroups);
  const before = new Set(old.unitGroups);
  if (before.size === row.unitGroups.length && row.unitGroups.every((id) => before.has(id))) return;
  const [was, is] = await Promise.all([coveredBy(old.unitGroups), coveredBy(row.unitGroups)]);
  const had = new Set(was);
  const has = new Set(is);
  await replay([...was.filter((id) => !has.has(id)), ...is.filter((id) => !had.has(id))]);
}

const replay = (unitIds: string[]): Promise<void> =>
  afterWrite(async () => {
    for (const id of unitIds) await serially(unitLane(id), () => requestReplay(id, new Date(0)));
  });

const naming = (groupId: string) => sql`jsonb_exists(${zone.unitGroups}, ${groupId})`;

/**
 * These units joined or left the group: a zone that names it covers them differently now, so they
 * are recomputed when one does.
 */
export async function regroupZones(groupId: string, unitIds: string[]): Promise<void> {
  if (unitIds.length === 0) return;
  const named = await db.select({ id: zone.id }).from(zone).where(naming(groupId)).limit(1);
  if (named.length > 0) await replay(unitIds);
}

/**
 * Strikes a group that goes from every zone naming it, inside the transaction that deletes it, and
 * answers the recompute to run once the transaction commits. A zone naming this group alone would be
 * left naming none, which covers every unit, so the delete is refused instead of widening the zone.
 */
export async function strikeGroup(
  tx: Tx,
  groupId: string,
  unitIds: string[],
): Promise<Refusal | (() => Promise<void>)> {
  const alone = await tx
    .select({ name: zone.name })
    .from(zone)
    .where(sql`${zone.unitGroups} = jsonb_build_array(${groupId}::text)`)
    .orderBy(zone.name);
  if (alone.length > 0)
    return {
      error: `the zones ${alone.map((one) => one.name).join(', ')} apply to this group alone; give them another unit group, or none to cover every unit, first`,
    };
  const struck = await tx
    .update(zone)
    .set({ unitGroups: sql`${zone.unitGroups} - ${groupId}::text`, updatedAt: new Date() })
    .where(naming(groupId))
    .returning({ id: zone.id });
  return struck.length === 0 ? async () => {} : () => replay(unitIds);
}

/// The write, or the refusal when the name is another zone's, lower-cased: `zone_name` decides
/// that, so a race between two saves cannot slip past a read made first.
async function unlessTaken(name: string, write: () => Promise<void>): Promise<Refusal | null> {
  try {
    await write();
    return null;
  } catch (error) {
    const index = violatedUnique(error);
    if (index === 'zone_name' || index === '') return taken(name);
    throw error;
  }
}

export async function createZone(body: unknown, by: string | null): Promise<Zone | Refusal> {
  const draft = await draftOf(body);
  if ('error' in draft) return draft;
  if ((await zoneRows()).length >= limits.zones.count)
    return { error: `an organisation may keep at most ${limits.zones.count} zones` };
  const id = randomUUID();
  const saved = await unlessTaken(draft.row.name, () =>
    db.transaction(async (tx) => {
      await tx.insert(zone).values({ id, ...draft.row, createdBy: by });
      await setZoneGroups(tx, id, draft.zoneGroups);
    }),
  );
  if (saved) return saved;
  await recompute(draft.row.unitGroups);
  return (await getZone(id)) as Zone;
}

/** The zone in place of the old one; undefined when there is no such zone. */
export async function replaceZone(id: string, body: unknown): Promise<Zone | Refusal | undefined> {
  const old = (await db.select(columns(zone)).from(zone).where(eq(zone.id, id)))[0];
  if (!old) return undefined;
  const draft = await draftOf(body);
  if ('error' in draft) return draft;
  const saved = await unlessTaken(draft.row.name, () =>
    db.transaction(async (tx) => {
      await tx
        .update(zone)
        .set({ ...draft.row, updatedAt: new Date() })
        .where(eq(zone.id, id));
      await setZoneGroups(tx, id, draft.zoneGroups);
    }),
  );
  if (saved) return saved;
  await recomputeChange(old, draft.row);
  return (await getZone(id)) as Zone;
}

/// Each alert a deleted zone or zone group was taken out of, and whether it is still on.
export type Forgotten = { id: string; enabled: boolean }[];

/**
 * The zone that went to the trash, with every visit recorded for it; undefined when there was none.
 * Alerts that named the zone keep the edit `forgetZone` made; a restore does not put the zone back
 * into them.
 */
export async function deleteZone(
  id: string,
  by: { id: string | null; name: string } = { id: null, name: '' },
): Promise<(Zone & { forgotten: Forgotten }) | undefined> {
  const found = await getZone(id);
  if (!found) return undefined;
  // Loaded here: the alerts module reaches this one through fleet, and a static import is a cycle.
  const { forgetZone } = await import('../alerts/index.js');
  /// In the engine's line: stripping an alert switched off drops engine state a turn would write.
  const forgotten = await serially(ALL, () =>
    db.transaction(async () => {
      await putInTrash('zone', id, by);
      return await forgetZone({ zoneId: id });
    }),
  );
  /// A visit still open in the engine's state would close later and be written for a zone that is
  /// gone, so the units it covered are recomputed too.
  await recompute(found.unitGroups);
  return { ...found, forgotten };
}

/** Recomputes the units the restored zone covers, so open visits pick up again. */
export async function recomputeRestoredZone(id: string): Promise<void> {
  const found = await getZone(id);
  if (found) await recompute(found.unitGroups);
}

/** The zones each unit is inside now, by name, from its open visits; see `openVisits`. */
export async function zonesNow(
  units: { id: string }[],
  now = new Date(),
): Promise<Map<string, Unit['zones']>> {
  const out = new Map<string, Unit['zones']>();
  const rows = units.length > 0 ? await zoneRows() : [];
  if (rows.length === 0) return out;
  const wanted = new Set(units.map((unit) => unit.id));
  const open = await openVisits(now);
  const byId = new Map(rows.map((row) => [row.id, row]));
  for (const { unitId, zoneId } of open) {
    const row = byId.get(zoneId);
    if (!row || !wanted.has(unitId)) continue;
    out.set(unitId, [
      ...(out.get(unitId) ?? []),
      { id: row.id, name: row.name, colour: row.colour },
    ]);
  }
  for (const zones of out.values()) zones.sort((a, b) => a.name.localeCompare(b.name));
  return out;
}

/**
 * For each spot, the name of the zone that covers the unit and contains it, the first by name when
 * several do; null outside every zone and for a spot that is not one.
 */
export async function zoneNamesAt(
  unitId: string,
  spots: { lat: number; lon: number }[],
): Promise<(string | null)[]> {
  const rows = await zoneRows();
  if (rows.length === 0) return spots.map(() => null);
  const groups = (await groupIdsOf([unitId])).get(unitId);
  const mine = rows
    .filter((row) => covers(row, groups))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((row) => ({ name: row.name, shape: geofenceOf(row) }));
  return spots.map(
    ({ lat, lon }) =>
      (Number.isFinite(lat) && Number.isFinite(lon)
        ? mine.find((one) => isPointInGeofence(lat, lon, one.shape))?.name
        : undefined) ?? null,
  );
}
