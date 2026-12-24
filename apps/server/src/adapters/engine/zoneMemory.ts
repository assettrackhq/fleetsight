// What the engine remembers of the zones a unit is in, read off one fix where the fix alone tells.
import {
  type EngineGeofenceShape,
  IntervalEngine,
  isPointInGeofence,
  isPointNearGeofence,
  type NormalizedMessage,
} from 'fleet-telematics-engine';
import type { Feeder } from './feed.js';
import type { TripSettings } from './tripSettings.js';

/// What the engine keeps of the zones a unit is in, by a name it does not export.
export const ZONE_MEMORY = 'geofence-memory';
export type ZoneMemory = { last?: { at: string; lat: number; lon: number }; inside?: string[] };

export type Unit = { id: string; ident: string; settings: TripSettings };
export type Probe = {
  unit: Unit;
  feeder: (memory?: ZoneMemory) => Promise<Feeder>;
  zones: EngineGeofenceShape[];
  pause: () => Promise<void>;
};

/// The engine's own band and least satellites, which it does not export. They only pick the fixes
/// worth an engine run (`zonesAfter`), so a value that differs from the engine's costs time and
/// never a wrong start.
const ZONE_BAND_M = 25;
const ZONE_MIN_SATELLITES = 3;

/// Whether `fix` looks to settle every zone: a position, and in no zone's band.
const settles = ({ zones }: Probe, fix: NormalizedMessage): boolean => {
  const { lat, lon, satellites } = fix;
  if (lat === null || lon === null) return false;
  if (satellites !== null && satellites < ZONE_MIN_SATELLITES) return false;
  return !zones.some(
    (zone) =>
      isPointNearGeofence(lat, lon, zone, ZONE_BAND_M) && !isPointInGeofence(lat, lon, zone),
  );
};

/// Lets every other unit and request in once this much time went by without a pause.
const TURN_MS = 10;
export function pauses() {
  let since = performance.now();
  return async () => {
    if (performance.now() - since < TURN_MS) return;
    await new Promise<void>((done) => setImmediate(done));
    since = performance.now();
  };
}

/// The zone memory after `fix`, when it is the same whatever the unit was in before: within the
/// engine's band outside a zone it is in it only if it already was.
export async function zonesAfter(probe: Probe, fix: NormalizedMessage) {
  if (!settles(probe, fix)) return undefined;
  const { unit, feeder, zones } = probe;
  const after = async (inside: string[]) => {
    const { context } = await feeder({ inside });
    const messages = [fix];
    await new IntervalEngine(context).process([
      { vehicleId: unit.id, organizationId: unit.id, messages },
    ]);
    const kept = await context.states.getBatch<ZoneMemory>([ZONE_MEMORY], [unit.id]);
    return kept.get(unit.id)?.get(ZONE_MEMORY);
  };
  const [none, all] = [await after([]), await after(zones.map((zone) => zone.id))];
  return none?.last && none.inside?.length === all?.inside?.length ? none : undefined;
}
