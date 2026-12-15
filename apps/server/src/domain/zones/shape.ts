// A zone's shape between the contract and the table: a polygon or a line is refused rather than
// repaired, so what is stored is exactly what was drawn: each ring closed, as a GeoJSON Polygon or
// MultiPolygon, and a line's route as a LineString with half its width as the radius. Every edge
// runs the short way round, across the 180° meridian when that is shorter.
import { unwrapped, wrapped, type ZonePart, type ZoneShape } from '@fleetsight-core/contract';
import { isPointInPolygon } from 'fleet-telematics-engine';
import { limits } from '../../config/limits.js';
import type { ZoneGeometry, ZoneRow } from '../../db/schema.js';

export type Stored = Pick<ZoneRow, 'kind' | 'geometry' | 'centerLat' | 'centerLon' | 'radiusM'>;

type Point = { lat: number; lon: number };
type Ring = Point[];
type LonLat = [number, number];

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

/// Whether the corners all lie on one line. Twice the signed area is summed about the first corner
/// and counts as zero within the rounding of those differences, each off by up to an epsilon of the
/// coordinates themselves: corners typed or computed in floating point are seldom exactly in line.
function flat(points: Point[]): boolean {
  const [o = { lat: 0, lon: 0 }] = points;
  const most = Math.max(...points.map((p) => Math.max(Math.abs(p.lat), Math.abs(p.lon))), 1);
  let sum = 0;
  let spread = 0;
  for (const [i, p] of points.entries()) {
    const q = points[(i + 1) % points.length] as Point;
    const [px, py, qx, qy] = [p.lon - o.lon, p.lat - o.lat, q.lon - o.lon, q.lat - o.lat];
    sum += px * qy - qx * py;
    spread += Math.abs(px) + Math.abs(py) + Math.abs(qx) + Math.abs(qy);
  }
  return Math.abs(sum) <= 8 * Number.EPSILON * most * spread;
}

/// A ring that goes round a pole: walked the short way round edge by edge, it comes back a whole turn
/// away from where it began. Asked of a ring already unwrapped.
const circles = (ring: Ring) => Math.abs((ring.at(-1) as Point).lon - (ring[0] as Point).lon) > 180;

/// A part in one frame, its outline the short way round and each hole beside it, so a part drawn
/// across the 180° meridian is tested on the plane as it lies on the globe.
const framed = (part: ZonePart): ZonePart => {
  const points = unwrapped(part.points);
  return { points, holes: part.holes.map((hole) => unwrapped(hole, points[0]?.lon)) };
};

/// The part a whole number of turns east.
const turned = (part: ZonePart, turns: number): ZonePart => {
  const move = (ring: Ring) => ring.map((p) => ({ ...p, lon: p.lon + 360 * turns }));
  return { points: move(part.points), holes: part.holes.map(move) };
};

/// Repeated corners dropped, and a ring sent already closed is the same ring.
const once = (points: Point[]) =>
  points.filter((p, i) => i === 0 || !same(p, points[i - 1] as Point));

function tidy(ring: Ring): Ring {
  const points = once(ring);
  return points.length > 1 && same(points[0] as Point, points.at(-1) as Point)
    ? points.slice(0, -1)
    : points;
}

const lonLat = (ring: Ring) => ring.map((p): LonLat => [p.lon, p.lat]);

/// Whether any edge of one ring touches any edge of the other.
function touch(a: Ring, b: Ring): boolean {
  const edge = (ring: Ring, i: number) => [ring[i], ring[(i + 1) % ring.length]] as [Point, Point];
  for (let i = 0; i < a.length; i += 1)
    for (let j = 0; j < b.length; j += 1) if (cross(...edge(a, i), ...edge(b, j))) return true;
  return false;
}

/// Whether ring a lies inside ring b. Asked only once the two do not touch, so one corner decides.
const inside = (a: Ring, b: Ring) => isPointInPolygon(a[0]!.lat, a[0]!.lon, lonLat(b));

/// Whether a ring lies in a part's area: inside its outline and in none of its holes.
const inPart = (ring: Ring, part: ZonePart) =>
  inside(ring, part.points) && !part.holes.some((hole) => inside(ring, hole));

/// The first thing wrong with a polygon's parts, as a person reads it; undefined when nothing is.
function refusal(drawn: ZonePart[]): string | undefined {
  const parts = drawn.map(framed);
  const most = limits.zones.points;
  const count = parts.reduce(
    (sum, part) => sum + part.points.length + part.holes.reduce((n, hole) => n + hole.length, 0),
    0,
  );
  if (count > most)
    return `a polygon may have at most ${most} points, outlines and holes together; this one has ${count}`;
  const whose = (p: number) => (parts.length > 1 ? `part ${p + 1}’s ` : '');
  for (const [p, part] of parts.entries()) {
    const outline = parts.length > 1 ? `part ${p + 1}’s outline` : 'the outline';
    const rings = [part.points, ...part.holes];
    for (const [r, ring] of rings.entries()) {
      const name = r === 0 ? outline : `${whose(p)}hole ${r}`;
      if (ring.length < 3) return `${name} needs at least three different points`;
      if (circles(ring)) return `${name} goes round a pole; draw it without circling the pole`;
      if (selfIntersects(ring)) return `${name}’s edges cross; draw it without crossings`;
      if (flat(ring)) return `${name} needs an area: its points lie on one line`;
    }
    for (const [h, hole] of part.holes.entries()) {
      const name = `${whose(p)}hole ${h + 1}`;
      if (touch(hole, part.points) || !inside(hole, part.points))
        return `${name} is not wholly inside ${outline}; a hole lies inside its outline without touching it`;
      for (const [g, other] of part.holes.slice(0, h).entries())
        if (touch(hole, other) || inside(hole, other) || inside(other, hole))
          return `${whose(p)}holes ${g + 1} and ${h + 1} touch or overlap; draw them apart`;
    }
  }
  for (const [b, later] of parts.entries())
    for (const [a, part] of parts.slice(0, b).entries()) {
      const rings = (one: ZonePart) => [one.points, ...one.holes];
      const meet = (other: ZonePart) =>
        rings(part).some((ring) => rings(other).some((one) => touch(ring, one))) ||
        inPart(other.points, part) ||
        inPart(part.points, other);
      if ([-1, 0, 1].some((turns) => meet(turned(later, turns))))
        return `parts ${a + 1} and ${b + 1} touch or overlap; draw them apart`;
    }
  return undefined;
}

/// The first thing wrong with a line's route; undefined when nothing is.
function routeRefusal(points: Point[]): string | undefined {
  const most = limits.zones.points;
  if (points.length > most)
    return `a line may have at most ${most} points; this one has ${points.length}`;
  if (points.every((p) => same(p, points[0] as Point)))
    return 'the line needs a length: its points are all the same place';
  /// The engine measures a fix's distance to each step relative to the fix, so a step across the
  /// 180° meridian would read the long way round from the far side of the globe.
  if (points.some((p, i) => i > 0 && Math.abs(p.lon - (points[i - 1] as Point).lon) > 180))
    return 'the line crosses the 180° meridian; draw it as two zones';
  return undefined;
}

/// The mean of the points, taken the short way round between each one and the next.
const mean = (points: Point[]): Point => {
  const path = unwrapped(points);
  const sum = (of: 'lat' | 'lon') => path.reduce((total, p) => total + p[of], 0) / path.length;
  return { lat: sum('lat'), lon: wrapped(sum('lon')) };
};

const closed = (ring: Ring): LonLat[] => lonLat([...ring, ring[0] as Point]);
const opened = (ring: LonLat[]): Ring => ring.slice(0, -1).map(([lon, lat]) => ({ lat, lon }));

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
  if (shape.kind === 'line') {
    /// A GPS track repeats a fix while the vehicle stands; the repeat adds nothing to the route.
    const points = once(shape.points);
    const error = routeRefusal(points);
    if (error) return { error };
    const centre = mean(points);
    return {
      kind: 'line',
      geometry: { type: 'LineString', coordinates: lonLat(points) },
      centerLat: centre.lat,
      centerLon: centre.lon,
      radiusM: shape.widthM / 2,
    };
  }
  const parts = shape.parts.map((part) => ({
    points: tidy(part.points),
    holes: part.holes.map(tidy),
  }));
  const error = refusal(parts);
  if (error) return { error };
  const polygons = parts.map((part) => [part.points, ...part.holes].map(closed));
  const geometry: ZoneGeometry =
    polygons.length === 1
      ? { type: 'Polygon', coordinates: polygons[0] as LonLat[][] }
      : { type: 'MultiPolygon', coordinates: polygons };
  /// The mean of the outlines' corners: where the map writes the name, not a centroid anything
  /// measures by.
  const centre = mean(parts.flatMap((part) => part.points));
  return {
    kind: 'polygon',
    geometry,
    centerLat: centre.lat,
    centerLon: centre.lon,
    radiusM: null,
  };
}

/**
 * The shape as the contract reads it: each ring without its closing point. A Polygon, which every
 * row saved before parts existed is, reads as one part.
 */
export function shapeOf(row: Stored): ZoneShape {
  if (row.kind === 'circle')
    return { kind: 'circle', lat: row.centerLat, lon: row.centerLon, radiusM: row.radiusM ?? 0 };
  const geometry = row.geometry;
  if (row.kind === 'line')
    return {
      kind: 'line',
      points: (geometry?.type === 'LineString' ? geometry.coordinates : []).map(([lon, lat]) => ({
        lat,
        lon,
      })),
      widthM: (row.radiusM ?? 0) * 2,
    };
  const polygons = !geometry
    ? []
    : geometry.type === 'Polygon'
      ? [geometry.coordinates]
      : geometry.type === 'MultiPolygon'
        ? geometry.coordinates
        : [];
  return {
    kind: 'polygon',
    parts: polygons.map(([outline = [], ...holes]) => ({
      points: opened(outline),
      holes: holes.map(opened),
    })),
  };
}
