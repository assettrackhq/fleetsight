// A zone's shape as the editor holds it and the map draws it. The editor keeps one list of points
// for both kinds, the circle's centre being its first, so a half-drawn shape has somewhere to live
// before the contract's ZoneShape can describe it.

import type { ZoneShape } from '@/api';

export type Point = { lat: number; lon: number };
export type ZoneKind = ZoneShape['kind'];
export type Draft = { kind: ZoneKind; points: Point[]; radiusM: number };

/** Metres per radian of latitude: the mean Earth radius, as the engine's point tests take it. */
const EARTH_M = 6_371_008.8;
/** Corners of the polygon a circle is drawn as: round at any zoom a zone is looked at. */
const CIRCLE_STEPS = 64;

const rad = (deg: number) => (deg * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

export function metresBetween(a: Point, b: Point): number {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** The point `metres` from `from` on a compass bearing. */
export function offset(from: Point, metres: number, bearing: number): Point {
  const d = metres / EARTH_M;
  const b = rad(bearing);
  const lat1 = rad(from.lat);
  const lat = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(b));
  const lon =
    rad(from.lon) +
    Math.atan2(
      Math.sin(b) * Math.sin(d) * Math.cos(lat1),
      Math.cos(d) - Math.sin(lat1) * Math.sin(lat),
    );
  return { lat: deg(lat), lon: deg(lon) };
}

/** The outline as GeoJSON wants it: longitude first, the first corner repeated at the end. */
export function ringOf(shape: ZoneShape): [number, number][] {
  const corners =
    shape.kind === 'circle'
      ? Array.from({ length: CIRCLE_STEPS }, (_, i) =>
          offset(shape, shape.radiusM, (360 * i) / CIRCLE_STEPS),
        )
      : shape.points;
  const ring = corners.map((p) => [p.lon, p.lat] as [number, number]);
  return ring[0] ? [...ring, ring[0]] : ring;
}

/** Where a zone's name goes. shortcut: a polygon's corner average, which can fall outside a
 * concave one; a pole of inaccessibility is the upgrade when a real zone shows it. */
export function centreOf(shape: ZoneShape): Point {
  if (shape.kind === 'circle') return shape;
  const n = shape.points.length;
  return {
    lat: shape.points.reduce((s, p) => s + p.lat, 0) / n,
    lon: shape.points.reduce((s, p) => s + p.lon, 0) / n,
  };
}

/** Whether a point is inside: within the radius, or an odd number of edges east of it. */
export function contains(shape: ZoneShape, p: Point): boolean {
  if (shape.kind === 'circle') return metresBetween(shape, p) <= shape.radiusM;
  let inside = false;
  const ring = shape.points;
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

const side = (a: Point, b: Point, c: Point) =>
  Math.sign((b.lon - a.lon) * (c.lat - a.lat) - (b.lat - a.lat) * (c.lon - a.lon));

/** Whether two edges of the closed ring cross; neighbours share a corner and do not count. */
export function crosses(points: Point[]): boolean {
  const n = points.length;
  const at = (i: number) => points[i % n] as Point;
  for (let i = 0; i < n; i += 1)
    for (let j = i + 2; j < n; j += 1) {
      if (i === 0 && j === n - 1) continue;
      const [a, b, c, d] = [at(i), at(i + 1), at(j), at(j + 1)];
      if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) return true;
    }
  return false;
}

export function toDraft(shape: ZoneShape): Draft {
  return shape.kind === 'circle'
    ? { kind: 'circle', points: [{ lat: shape.lat, lon: shape.lon }], radiusM: shape.radiusM }
    : { kind: 'polygon', points: shape.points, radiusM: 0 };
}

/** The shape a save sends, or null while the draft is not one yet. */
export function toShape(draft: Draft): ZoneShape | null {
  const [centre] = draft.points;
  if (draft.kind === 'circle')
    return centre && draft.radiusM > 0
      ? { kind: 'circle', lat: centre.lat, lon: centre.lon, radiusM: draft.radiusM }
      : null;
  return draft.points.length >= 3 ? { kind: 'polygon', points: draft.points } : null;
}

/** A click on the map: a polygon's next corner, or a circle's centre when it has none. */
export function addPoint(draft: Draft, point: Point, radiusM: number): Draft {
  if (draft.kind === 'polygon') return { ...draft, points: [...draft.points, point] };
  return draft.points.length ? draft : { ...draft, points: [point], radiusM };
}

export function movePoint(draft: Draft, index: number, point: Point): Draft {
  return { ...draft, points: draft.points.map((p, i) => (i === index ? point : p)) };
}

export function dropPoint(draft: Draft, index: number): Draft {
  return { ...draft, points: draft.points.filter((_, i) => i !== index) };
}

/** A radius a person would type: whole metres, tens past a hundred. */
export const roundRadius = (metres: number) =>
  Math.max(1, metres < 100 ? Math.round(metres) : Math.round(metres / 10) * 10);
