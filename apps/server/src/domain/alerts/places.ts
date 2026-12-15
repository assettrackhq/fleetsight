// The zone a zone trigger's firing was for, named as it is called when it fires.
import type { AlertZone } from '@fleetsight-core/contract';
import { isPointInGeofence } from 'fleet-telematics-engine';
import {
  alertRows,
  geofenceOf,
  partitionOf,
  placeIds,
  zoneMembers,
  zoneRows,
} from '../../adapters/engine/index.js';
import type { ZoneRow } from '../../db/schema.js';
import type { Firing } from './fire.js';

export type PlaceContext = { members: Map<string, string[]>; zones: ZoneRow[] };

/// Which zones each zone group holds, and every zone, as they are now.
export async function placeContext(): Promise<PlaceContext> {
  const [members, zones] = await Promise.all([zoneMembers(), zoneRows()]);
  return { members, zones };
}

/// The first of `ids`, in their order, that holds the point; none without one.
export function zoneAt(
  lat: number | null | undefined,
  lon: number | null | undefined,
  ids: string[],
  ctx: PlaceContext,
): ZoneRow | undefined {
  if (lat == null || lon == null) return undefined;
  const byId = new Map(ctx.zones.map((row) => [row.id, row]));
  for (const id of ids) {
    const row = byId.get(id);
    if (row && isPointInGeofence(lat, lon, geofenceOf(row))) return row;
  }
  return undefined;
}

/**
 * A zone trigger's firing with the zone it was for, or null when it was for a zone the alert does
 * not name. Inside is the transition's partition. Outside starts nowhere and ends in the zone the
 * unit came back into, found from the fix that closed it; one the sweeper closed has no fix, so
 * none.
 */
export function placeOf(f: Firing, trigger: AlertZone, ctx: PlaceContext): Firing | null {
  const ids = placeIds(trigger, ctx.members);
  if (trigger.inside) {
    const id = partitionOf(f.t);
    if (!ids.includes(id)) return null;
    const name = ctx.zones.find((row) => row.id === id)?.name;
    return { ...f, place: { zoneId: id, zone: name ?? '' } };
  }
  const zone = f.edge === 'end' ? (zoneAt(f.t.lat, f.t.lon, ids, ctx)?.name ?? '') : '';
  return { ...f, place: { zoneId: null, zone } };
}

/// Each firing with its zone when its alert has a zone trigger, those for no zone it names left out.
export async function placeFirings(firings: Firing[]): Promise<Firing[]> {
  if (firings.length === 0) return firings;
  const triggers = new Map<string, AlertZone>();
  for (const row of await alertRows())
    if (row.trigger.kind === 'zone') triggers.set(row.id, row.trigger);
  if (!firings.some((f) => triggers.has(f.alertId))) return firings;
  const ctx = await placeContext();
  return firings.flatMap((f) => {
    const trigger = triggers.get(f.alertId);
    if (!trigger) return [f];
    const placed = placeOf(f, trigger, ctx);
    return placed ? [placed] : [];
  });
}
