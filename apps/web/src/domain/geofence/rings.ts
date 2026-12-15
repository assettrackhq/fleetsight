// Rings on a flat lon/lat plane: the point and crossing tests behind the zone editor and the map.
import { unwrapped } from '@fleetsight-core/contract';
import type { ZoneShape } from '@/api';

export type Point = { lat: number; lon: number };
export type Part = { points: Point[]; holes: Point[][] };
type Polygon = Extract<ZoneShape, { kind: 'polygon' }>;

/** A part in one frame: its outline the short way round, as the server reads every edge, and each
 * hole beside it, so a part drawn across the 180° meridian draws and tests in one piece. */
export function framed(part: Part): Part {
  const points = unwrapped(part.points);
  return { points, holes: part.holes.map((hole) => unwrapped(hole, points[0]?.lon)) };
}

export const area = (ring: Point[]) =>
  Math.abs(
    ring.reduce((s, a, i) => {
      const b = ring[(i + 1) % ring.length] as Point;
      return s + a.lon * b.lat - b.lon * a.lat;
    }, 0),
  );

/** Whether a point is an odd number of the ring's edges east of it. */
export function inRing(ring: Point[], p: Point): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const a = ring[i] as Point;
    const b = ring[j] as Point;
    if (
      a.lat > p.lat !== b.lat > p.lat &&
      p.lon < ((b.lon - a.lon) * (p.lat - a.lat)) / (b.lat - a.lat) + a.lon
    )
      inside = !inside;
  }
  return inside;
}

/** inRing with the ring walked the short way round and the point moved beside it. */
export function inPlace(ring: Point[], p: Point): boolean {
  const flat = unwrapped(ring);
  return inRing(flat, unwrapped([p], flat[0]?.lon)[0] ?? p);
}

const side = (a: Point, b: Point, c: Point) =>
  Math.sign((b.lon - a.lon) * (c.lat - a.lat) - (b.lat - a.lat) * (c.lon - a.lon));

const edgesOf = (ring: Point[]) =>
  ring.map((a, i) => [a, ring[(i + 1) % ring.length] as Point] as const);

const cut = ([a, b]: readonly [Point, Point], [c, d]: readonly [Point, Point]) =>
  side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;

/** Whether two edges of the closed ring cross; neighbours share a corner and do not count. */
export function crosses(points: Point[]): boolean {
  const edges = edgesOf(points);
  const n = edges.length;
  for (let i = 0; i < n; i += 1)
    for (let j = i + 2; j < n; j += 1) {
      if (i === 0 && j === n - 1) continue;
      if (cut(edges[i] as (typeof edges)[0], edges[j] as (typeof edges)[0])) return true;
    }
  return false;
}

/** Whether a hole lies wholly inside its outline: every corner in, no edge across. */
export function holeInside(outline: Point[], hole: Point[]): boolean {
  const rim = edgesOf(outline);
  return (
    hole.every((p) => inRing(outline, p)) && !edgesOf(hole).some((e) => rim.some((r) => cut(e, r)))
  );
}

/** What is wrong with a polygon as the server sees it, bar overlapping parts and the point limit. */
export function problemOf(shape: Polygon): 'crosses' | 'hole_outside' | null {
  for (const part of shape.parts.map(framed)) {
    if ([part.points, ...part.holes].some(crosses)) return 'crosses';
    if (!part.holes.every((h) => holeInside(part.points, h))) return 'hole_outside';
  }
  return null;
}
