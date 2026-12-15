// The zones the engine tests each unit's fixes against. Kept per organisation until one of its zones
// changes; who is in which group is read on every call, so a membership change needs no drop.

import { inArray, sql } from 'drizzle-orm';
import type { EngineGeofenceShape } from 'fleet-telematics-engine';
import { columns, db, rowsOf } from '../../db/client.js';
import { currentOrg } from '../../db/org.js';
import { unitGroupMember, type ZoneRow, zone, zoneGroupZone } from '../../db/schema.js';
import { ENGINE_TYPE, testedGeometry } from '../../reports/geofence.js';

type Shaped = Pick<ZoneRow, 'id' | 'kind' | 'geometry' | 'centerLat' | 'centerLon' | 'radiusM'>;

/// A zone as the engine's point test reads it: a circle by centre and radius, a polygon by its rings,
/// a line by its route and half its width as the radius.
export const geofenceOf = (row: Shaped): EngineGeofenceShape => ({
  id: row.id,
  type: ENGINE_TYPE[row.kind],
  geometry: testedGeometry(row.geometry),
  centerLat: row.centerLat,
  centerLon: row.centerLon,
  radius: row.radiusM,
});

/// The zones each organisation read last, under the mark they were read at.
const cache = new Map<string, { mark: string; rows: ZoneRow[] }>();

/**
 * Every zone of the caller's organisation. Kept per organisation and dropped on any change to its
 * zones, whichever process or transaction made it: the mark is every row's id and `xmin`, which a
 * write of the row changes, so one small read decides whether the kept rows still hold. A change
 * still uncommitted is seen only by its own transaction, as it is in the table.
 */
export async function zoneRows(): Promise<ZoneRow[]> {
  const org = currentOrg();
  const [found] = await rowsOf<{ mark: string | null }>(
    sql`select md5(string_agg(id || ':' || xmin::text, ',' order by id)) as mark from zone`,
  );
  const mark = found?.mark ?? '';
  const held = cache.get(org);
  if (held?.mark === mark) return held.rows;
  const rows = await db.select(columns(zone)).from(zone);
  cache.set(org, { mark, rows });
  return rows;
}

/// Whether a zone covers a unit in these groups: every unit when it names none.
export const covers = (row: Pick<ZoneRow, 'unitGroups'>, groups: string[] | undefined): boolean =>
  row.unitGroups.length === 0 || row.unitGroups.some((id) => groups?.includes(id) === true);

/// The groups each unit is in; a unit in none is absent.
export async function groupIdsOf(unitIds: string[]): Promise<Map<string, string[]>> {
  const found = new Map<string, string[]>();
  if (unitIds.length === 0) return found;
  for (const row of await db
    .select({ groupId: unitGroupMember.groupId, unitId: unitGroupMember.unitId })
    .from(unitGroupMember)
    .where(inArray(unitGroupMember.unitId, unitIds)))
    found.set(row.unitId, [...(found.get(row.unitId) ?? []), row.groupId]);
  return found;
}

/// The zones that apply to each unit, as the engine takes them. A unit no zone covers is absent.
export async function zonesFor(unitIds: string[]): Promise<Map<string, EngineGeofenceShape[]>> {
  const rows = await zoneRows();
  const out = new Map<string, EngineGeofenceShape[]>();
  if (rows.length === 0) return out;
  const groups = rows.some((row) => row.unitGroups.length > 0)
    ? await groupIdsOf(unitIds)
    : new Map<string, string[]>();
  for (const unitId of unitIds) {
    const shapes = rows.filter((row) => covers(row, groups.get(unitId))).map(geofenceOf);
    if (shapes.length > 0) out.set(unitId, shapes);
  }
  return out;
}

/// The zones in each zone group; a group with none is absent.
export async function zoneMembers(): Promise<Map<string, string[]>> {
  const found = new Map<string, string[]>();
  for (const row of await db
    .select({ groupId: zoneGroupZone.groupId, zoneId: zoneGroupZone.zoneId })
    .from(zoneGroupZone))
    found.set(row.groupId, [...(found.get(row.groupId) ?? []), row.zoneId]);
  return found;
}
