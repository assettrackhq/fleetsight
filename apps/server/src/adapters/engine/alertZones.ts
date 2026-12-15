// The zones an alert names, as the engine sees them. An alert's zones are tested for every unit it
// covers, whatever units a zone is scoped to on the map: the zone's scope says where it is drawn,
// the alert's units say who it watches.

import type { AlertZone } from '@fleetsight-core/contract';
import type { EngineGeofenceShape } from 'fleet-telematics-engine';
import type { AlertRow, ZoneRow } from '../../db/schema.js';
import { alertsFor } from './alerts.js';
import type { Transition } from './message.js';
import { geofenceOf, zoneMembers, zoneRows, zonesFor } from './zones.js';

type Place = Pick<AlertZone, 'zoneIds' | 'groupIds'>;

/// The zones a trigger or filter names, its groups read as their zones now: each once, its own
/// zones first.
export function placeIds(place: Place, members: Map<string, string[]>): string[] {
  return [...new Set([...place.zoneIds, ...place.groupIds.flatMap((g) => members.get(g) ?? [])])];
}

/// The zone trigger and zone filters of an alert.
export const placesOf = (row: Pick<AlertRow, 'trigger' | 'filters'>): Place[] => [
  ...(row.trigger.kind === 'zone' ? [row.trigger] : []),
  ...row.filters.flatMap((one) => (one.kind === 'zone' ? [one] : [])),
];

/// Whether an alert names any zone, by its trigger or a filter.
export const hasPlace = (row: Pick<AlertRow, 'trigger' | 'filters'>): boolean =>
  placesOf(row).length > 0;

/// The `:iso` an engine transition id ends with; the ISO time holds colons of its own.
const STAMP = /:\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/**
 * The partition a transition of a partitioned calculator was for: a zone id when it partitions by
 * geofence, `''` when it does not. Pinned to the engine's transition id,
 * `slug:edge:vehicle:partition:iso`, of which `type` is `slug:edge`; cut from both ends, so a
 * partition holding a colon still reads whole.
 */
export function partitionOf(t: Pick<Transition, 'id' | 'type' | 'vehicleId'>): string {
  const prefix = `${t.type}:${t.vehicleId}:`;
  if (!t.id.startsWith(prefix) || !STAMP.test(t.id)) return '';
  return t.id.slice(prefix.length).replace(STAMP, '');
}

/// Each unit's own zones with the zones its alerts want added, each once.
export function withAlertZones(
  own: Map<string, EngineGeofenceShape[]>,
  wanted: Map<string, Set<string>>,
  rows: ZoneRow[],
): Map<string, EngineGeofenceShape[]> {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const out = new Map(own);
  for (const [unitId, ids] of wanted) {
    const shapes = own.get(unitId) ?? [];
    const have = new Set(shapes.map((shape) => shape.id));
    const added = [...ids].flatMap((id) => {
      const row = byId.get(id);
      return row && !have.has(id) ? [geofenceOf(row)] : [];
    });
    if (added.length > 0) out.set(unitId, [...shapes, ...added]);
  }
  return out;
}

/// The zones the engine tests each unit's fixes against: those scoped to it, and those of the
/// alerts covering it. `read` is the alerts already read for these units, when the caller has them.
export async function geofencesFor(
  unitIds: string[],
  read?: Map<string, AlertRow[]>,
): Promise<Map<string, EngineGeofenceShape[]>> {
  const [own, alerts] = await Promise.all([zonesFor(unitIds), read ?? alertsFor(unitIds)]);
  if (![...alerts.values()].some((rows) => rows.some(hasPlace))) return own;
  const [members, rows] = await Promise.all([zoneMembers(), zoneRows()]);
  const wanted = new Map<string, Set<string>>();
  for (const [unitId, covering] of alerts) {
    const ids = covering.flatMap((row) => placesOf(row).flatMap((p) => placeIds(p, members)));
    if (ids.length > 0) wanted.set(unitId, new Set(ids));
  }
  return withAlertZones(own, wanted, rows);
}
