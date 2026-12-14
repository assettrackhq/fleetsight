// Whether a point is in a zone, wherever the server tests one itself: the units inside now, the
// zone a trip set out from, a spot's name. A circle and a polygon go to the engine's own test; a
// line is tested here, by the engine's haversine, until the engine reads lines itself.
import { type GeofenceShape, haversineDistance, isPointInGeofence } from 'fleet-telematics-engine';

/// The engine's name for each kind of zone.
export const ENGINE_TYPE = { circle: 'CIRCLE', line: 'LINE', polygon: 'POLYGON' } as const;

/**
 * The metres from a point to the nearest point of a route of `[lon, lat]`. Each leg's nearest point
 * is found on a plane with longitude scaled to the point's latitude, which holds for legs of a road's
 * length, and the distance to it is measured by haversine, as a circle's radius is.
 */
export function metresToRoute(lat: number, lon: number, route: [number, number][]): number {
  const k = Math.cos((lat * Math.PI) / 180);
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i + 1 < route.length; i += 1) {
    const [aLon, aLat] = route[i] as [number, number];
    const [bLon, bLat] = route[i + 1] as [number, number];
    const [ax, ay, dx, dy] = [(aLon - lon) * k, aLat - lat, (bLon - aLon) * k, bLat - aLat];
    const length = dx * dx + dy * dy;
    const t = length === 0 ? 0 : Math.min(1, Math.max(0, -(ax * dx + ay * dy) / length));
    best = Math.min(
      best,
      haversineDistance(lat, lon, aLat + t * (bLat - aLat), aLon + t * (bLon - aLon)),
    );
  }
  return best;
}

/** Whether the point lies in the zone: within the radius of a line's route, or the engine's test. */
export function isPointInZone(lat: number, lon: number, shape: GeofenceShape): boolean {
  if (shape.type !== ENGINE_TYPE.line) return isPointInGeofence(lat, lon, shape);
  const geometry = shape.geometry as { type?: string; coordinates?: [number, number][] } | null;
  if (geometry?.type !== 'LineString' || !geometry.coordinates || shape.radius == null)
    return false;
  return metresToRoute(lat, lon, geometry.coordinates) <= shape.radius;
}
