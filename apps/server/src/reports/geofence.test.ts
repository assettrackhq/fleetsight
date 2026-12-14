// A line zone's test: within half its width of the route, measured to the nearest point of any leg.
import { haversineDistance } from 'fleet-telematics-engine';
import { expect, it } from 'vitest';
import { isPointInZone, metresToRoute } from './geofence.js';

/// East along the equator for 0.01°, then north for 0.01°.
const route: [number, number][] = [
  [0, 0],
  [0.01, 0],
  [0.01, 0.01],
];
const line = { type: 'LINE', geometry: { type: 'LineString', coordinates: route } };

it('measures to the nearest leg, not to the nearest corner', () => {
  /// Above the middle of the first leg: the corners are far, the leg is 0.0001° away.
  expect(metresToRoute(0.0001, 0.005, route)).toBeCloseTo(haversineDistance(0, 0, 0.0001, 0), 3);
  /// Past the end of the route: the distance is to its last point.
  expect(metresToRoute(0.02, 0.01, route)).toBeCloseTo(
    haversineDistance(0.02, 0.01, 0.01, 0.01),
    3,
  );
});

it('holds a point within half the width, and nothing past it', () => {
  const metresPerDegree = haversineDistance(0, 0, 1, 0);
  const at = (metres: number) =>
    isPointInZone(metres / metresPerDegree, 0.005, {
      ...line,
      centerLat: 0,
      centerLon: 0,
      radius: 20,
    });
  expect(at(19)).toBe(true);
  expect(at(21)).toBe(false);
  expect(isPointInZone(0, 0.005, { ...line, centerLat: 0, centerLon: 0, radius: null })).toBe(
    false,
  );
});
