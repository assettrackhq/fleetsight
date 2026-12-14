// A zone's shape between the contract and the table: a polygon is refused rather than repaired, so
// what is stored is exactly what was drawn, closed into a GeoJSON ring.
import type { ZoneShape } from '@fleetsight-core/contract';
import { limits } from '../../config/limits.js';
import type { ZoneGeometry, ZoneRow } from '../../db/schema.js';

export type Stored = Pick<ZoneRow, 'kind' | 'geometry' | 'centerLat' | 'centerLon' | 'radiusM'>;

type Point = { lat: number; lon: number };

const same = (a: Point, b: Point) => a.lat === b.lat && a.lon === b.lon;

/// Which side of the line a→b the point c is on: positive, negative or zero on it.
const turn = (a: Point, b: Point, c: Point) =>
  (b.lon - a.lon) * (c.lat - a.lat) - (b.lat - a.lat) * (c.lon - a.lon);

/// c lies within the box of a and b; with a zero turn, on the segment.
const within = (a: Point, b: Point, c: Point) =>
  Math.min(a.lon, b.lon) <= c.lon &&
  c.lon <= Math.max(a.lon, b.lon) &&
  Math.min(a.lat, b.lat) <= c.lat &&
  c.lat <= Math.max(a.lat, b.lat);

/// Whether segments p1-p2 and q1-q2 touch anywhere, endpoints included.
function cross(p1: Point, p2: Point, q1: Point, q2: Point): boolean {
  const d1 = turn(q1, q2, p1);
  const d2 = turn(q1, q2, p2);
  const d3 = turn(p1, p2, q1);
  const d4 = turn(p1, p2, q2);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0)))
    return true;
  return (
    (d1 === 0 && within(q1, q2, p1)) ||
    (d2 === 0 && within(q1, q2, p2)) ||
    (d3 === 0 && within(p1, p2, q1)) ||
    (d4 === 0 && within(p1, p2, q2))
  );
}

/// Whether any two edges that are not neighbours touch. Every pair: at most the point limit squared,
/// which the limit is there to bound.
export function selfIntersects(points: Point[]): boolean {
  const n = points.length;
  const at = (i: number) => points[i % n] as Point;
  for (let i = 0; i < n; i += 1)
    for (let j = i + 2; j < n; j += 1) {
      if (i === 0 && j === n - 1) continue;
      if (cross(at(i), at(i + 1), at(j), at(j + 1))) return true;
    }
  return false;
}

/// Twice the signed area, in degrees squared: zero for corners that all lie on one line.
const area = (points: Point[]) =>
  points.reduce((sum, p, i) => {
    const q = points[(i + 1) % points.length] as Point;
    return sum + p.lon * q.lat - q.lon * p.lat;
  }, 0);

/** The shape as the table keeps it, or why it is refused. */
export function toStored(shape: ZoneShape): Stored | { error: string } {
  if (shape.kind === 'circle')
    return {
      kind: 'circle',
      geometry: null,
      centerLat: shape.lat,
      centerLon: shape.lon,
      radiusM: shape.radiusM,
    };
  let points = shape.points.filter((p, i) => i === 0 || !same(p, shape.points[i - 1] as Point));
  /// A ring sent already closed is the same ring.
  if (points.length > 1 && same(points[0] as Point, points.at(-1) as Point))
    points = points.slice(0, -1);
  const most = limits.zones.points;
  if (points.length > most)
    return { error: `a polygon may have at most ${most} points; this one has ${points.length}` };
  if (points.length < 3) return { error: 'a polygon needs at least three different points' };
  if (selfIntersects(points))
    return { error: 'the polygon’s edges cross; draw it without crossings' };
  if (area(points) === 0) return { error: 'a polygon needs an area: its points lie on one line' };
  const ring = [...points, points[0] as Point].map((p): [number, number] => [p.lon, p.lat]);
  const geometry: ZoneGeometry = { type: 'Polygon', coordinates: [ring] };
  return {
    kind: 'polygon',
    geometry,
    /// The mean of the corners: where the map writes the name, not a centroid anything measures by.
    centerLat: points.reduce((sum, p) => sum + p.lat, 0) / points.length,
    centerLon: points.reduce((sum, p) => sum + p.lon, 0) / points.length,
    radiusM: null,
  };
}

/** The shape as the contract reads it: a polygon's ring without its closing point. */
export function shapeOf(row: Stored): ZoneShape {
  if (row.kind === 'circle')
    return { kind: 'circle', lat: row.centerLat, lon: row.centerLon, radiusM: row.radiusM ?? 0 };
  const ring = row.geometry?.coordinates[0] ?? [];
  return { kind: 'polygon', points: ring.slice(0, -1).map(([lon, lat]) => ({ lat, lon })) };
}
