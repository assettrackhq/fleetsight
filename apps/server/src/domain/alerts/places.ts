// The zone a zone trigger's firing was for, named as it is called when it fires.
import type { AlertZone } from '@fleetsight-core/contract';
import { isPointInGeofence } from 'fleet-telematics-engine';
import {
  geofenceOf,
  partitionOf,
  placeIds,
  zoneMembers,
  zoneRows,
} from '../../adapters/engine/index.js';
import type { AlertRow, ZoneRow } from '../../db/schema.js';
import type { Firing } from './fire.js';

export type PlaceContext = { members: Map<string, string[]>; zones: Map<string, ZoneRow> };

/// Which zones each zone group holds, and every zone by its id, as they are now.
export async function placeContext(): Promise<PlaceContext> {
  const [members, rows] = await Promise.all([zoneMembers(), zoneRows()]);
  return { members, zones: new Map(rows.map((row) => [row.id, row])) };
}

/// The first of `ids`, in their order, that holds the point; none without one.
export function zoneAt(
  lat: number | null | undefined,
  lon: number | null | undefined,
  ids: string[],
  ctx: PlaceContext,
): ZoneRow | undefined {
  if (lat == null || lon == null) return undefined;
  for (const id of ids) {
    const row = ctx.zones.get(id);
    if (row && isPointInGeofence(lat, lon, geofenceOf(row))) return row;
  }
  return undefined;
}

/**
 * A zone trigger's firing with the zone it was for, or null when it was for a zone the alert does
 * not name. Inside is the transition's partition. A start is held to the zones named now; an end
 * is not, so an episode whose zone left the alert's group since it began still closes. It must
 * pair with its zone's start, which `writeFirings` asks only when the alert writes starts
 * (`pairs`), so otherwise an end for a zone not named now goes. Outside starts nowhere and ends in
 * the zone the unit came back into, found from the fix that closed it; one the sweeper closed has
 * no fix, so none.
 */
export function placeOf(
  f: Firing,
  trigger: AlertZone,
  ctx: PlaceContext,
  pairs = true,
): Firing | null {
  const ids = placeIds(trigger, ctx.members);
  if (trigger.inside) {
    const id = partitionOf(f.t);
    if (id === '' || (!ids.includes(id) && (f.edge === 'start' || !pairs))) return null;
    return { ...f, place: { zoneId: id, zone: ctx.zones.get(id)?.name ?? '' } };
  }
  const zone = f.edge === 'end' ? (zoneAt(f.t.lat, f.t.lon, ids, ctx)?.name ?? '') : '';
  return { ...f, place: { zoneId: null, zone } };
}

/// Each firing with its zone when its alert, among `alerts`, has a zone trigger; those for no zone
/// it names left out. Reads nothing unless one has.
export async function placeFirings(
  firings: Firing[],
  alerts: Pick<AlertRow, 'id' | 'trigger' | 'edges'>[],
): Promise<Firing[]> {
  const zoned = new Map(
    alerts.flatMap((row) => (row.trigger.kind === 'zone' ? [[row.id, row]] : [])),
  );
  if (!firings.some((f) => !f.trigger && zoned.has(f.alertId))) return firings;
  const ctx = await placeContext();
  return firings.flatMap((f) => {
    const row = zoned.get(f.alertId);
    if (f.trigger || row?.trigger.kind !== 'zone') return [f];
    const placed = placeOf(f, row.trigger, ctx, row.edges.includes('start'));
    return placed ? [placed] : [];
  });
}
