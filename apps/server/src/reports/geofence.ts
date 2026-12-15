// The engine's name for each kind of zone and the geometry its point test reads, shared by the
// engine adapter and the reports that name a spot by the zone it lies in, so both hand the engine's
// point test the same shape.
import { unwrapped } from '@fleetsight-core/contract';

/// The engine's name for each kind of zone.
export const ENGINE_TYPE = { circle: 'CIRCLE', line: 'LINE', polygon: 'POLYGON' } as const;

type LonLat = [number, number];
type Rings = LonLat[][];
export type Geometry = { type: string; coordinates: unknown } | null;

/// A polygon's rings in one frame: the outline the short way round, each hole beside it.
function framed([outline = [], ...holes]: Rings): Rings {
  const shift = (ring: LonLat[], near?: number) =>
    unwrapped(
      ring.map(([lon, lat]) => ({ lon, lat })),
      near,
    ).map((p): LonLat => [p.lon, p.lat]);
  const first = shift(outline);
  return [first, ...holes.map((hole) => shift(hole, first[0]?.[0]))];
}

const tested = new WeakMap<object, Geometry>();

/**
 * The geometry the engine's point test reads. The engine tests a polygon on the plane, where an edge
 * across the 180° meridian runs the long way round; so a polygon that crosses it is tested in one
 * frame, past ±180, beside a copy a whole turn away, and a fix on either side of the meridian lands
 * in one of the two. A line needs nothing: the engine measures each step the short way already.
 */
export function testedGeometry(geometry: Geometry): Geometry {
  if (geometry?.type !== 'Polygon' && geometry?.type !== 'MultiPolygon') return geometry;
  const held = tested.get(geometry);
  if (held) return held;
  const polygons =
    geometry.type === 'Polygon'
      ? [geometry.coordinates as Rings]
      : (geometry.coordinates as Rings[]);
  const parts = polygons.map((polygon) => {
    const rings = framed(polygon);
    const lons = rings.flat().map(([lon]) => lon);
    const turn = Math.max(...lons) > 180 ? -360 : Math.min(...lons) < -180 ? 360 : 0;
    return turn === 0
      ? [polygon]
      : [rings, rings.map((ring) => ring.map(([lon, lat]): LonLat => [lon + turn, lat]))];
  });
  const out = parts.every((one) => one.length === 1)
    ? geometry
    : { type: 'MultiPolygon', coordinates: parts.flat() };
  tested.set(geometry, out);
  return out;
}
