// A zone's shape as the editor holds it and the map draws it. The editor keeps parts of rings for
// every kind, a circle's centre and a line's route being the first part's outline, so a half-drawn
// shape has somewhere to live before the contract's ZoneShape can describe it.

import { unwrapped, wrapped } from '@fleetsight-core/contract';
import type { ZoneShape } from '@/api';
import { area, framed, inPlace, type Part, type Point } from './rings';

export { crosses, holeInside, type Part, type Point, problemOf } from './rings';

export type ZoneKind = ZoneShape['kind'];
/** A ring of a draft: a part's outline when `hole` is null, else one of that part's holes. */
export type At = { part: number; hole: number | null };
/** `at` is the ring a click on the map adds a corner to; `widthM` is 0 until a line is given one. */
export type Draft = { kind: ZoneKind; parts: Part[]; radiusM: number; widthM: number; at: At };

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

/** A ring of corners has a shape from its third. */
const MIN_RING = 3;
const NO_PART: Part = { points: [], holes: [] };

export const emptyDraft = (kind: ZoneKind): Draft => ({
  kind,
  parts: [NO_PART],
  radiusM: 0,
  widthM: 0,
  at: { part: 0, hole: null },
});

/** GeoJSON polygons, one per part: longitude first, each ring closed by repeating its first corner.
 * A line has none: the map draws it as a line its width across. */
export function polygonsOf(shape: ZoneShape): [number, number][][][] {
  if (shape.kind === 'line') return [];
  const close = (corners: Point[]) => {
    const ring = corners.map((p) => [p.lon, p.lat] as [number, number]);
    return ring[0] ? [...ring, ring[0]] : ring;
  };
  if (shape.kind === 'circle')
    return [
      [
        close(
          Array.from({ length: CIRCLE_STEPS }, (_, i) =>
            offset(shape, shape.radiusM, (360 * i) / CIRCLE_STEPS),
          ),
        ),
      ],
    ];
  return shape.parts.map(framed).map((part) => [close(part.points), ...part.holes.map(close)]);
}

/** Every corner of a shape, for framing a map on it. */
/** A line's route as `[lon, lat]`, each step the short way round, so one across the 180° meridian
 * is drawn across it and not around the globe. */
export const routeOf = (points: Point[]): [number, number][] =>
  unwrapped(points).map((p) => [p.lon, p.lat]);

export const cornersOf = (shape: ZoneShape): [number, number][] =>
  shape.kind === 'line' ? routeOf(shape.points) : polygonsOf(shape).flat(2);

/** Where a zone's name goes: in its largest part. shortcut: that part's corner average, which can
 * fall outside a concave one or in a hole; a pole of inaccessibility is the upgrade when a real
 * zone shows it. */
export function centreOf(shape: ZoneShape): Point {
  if (shape.kind === 'circle') return shape;
  if (shape.kind === 'line')
    return shape.points[Math.floor((shape.points.length - 1) / 2)] as Point;
  const ring = shape.parts
    .map(framed)
    .reduce((a, b) => (area(b.points) > area(a.points) ? b : a)).points;
  const n = ring.length;
  return {
    lat: ring.reduce((s, p) => s + p.lat, 0) / n,
    lon: wrapped(ring.reduce((s, p) => s + p.lon, 0) / n),
  };
}

/** Metres from `p` to the segment a–b, on a plane laid flat at `p`: zones are small enough for it.
 * `a` is placed the short way from `p` and `b` the short way from `a`; both from `p` would turn a
 * segment across the 180° meridian into one across 0° for a point on the far side. */
export function metresToSegment(p: Point, a: Point, b: Point): number {
  const k = (EARTH_M * Math.PI) / 180;
  const kx = k * Math.cos(rad(p.lat));
  const u = { x: wrapped(a.lon - p.lon) * kx, y: (a.lat - p.lat) * k };
  const v = { x: u.x + wrapped(b.lon - a.lon) * kx, y: (b.lat - p.lat) * k };
  const dx = v.x - u.x;
  const dy = v.y - u.y;
  const t = dx || dy ? Math.max(0, Math.min(1, -(u.x * dx + u.y * dy) / (dx * dx + dy * dy))) : 0;
  return Math.hypot(u.x + t * dx, u.y + t * dy);
}

/** Whether a point is inside: within the radius, within half the width of the route, or in a
 * part's outline and none of its holes. */
export function contains(shape: ZoneShape, p: Point): boolean {
  if (shape.kind === 'circle') return metresBetween(shape, p) <= shape.radiusM;
  if (shape.kind === 'line')
    return shape.points
      .slice(1)
      .some((b, i) => metresToSegment(p, shape.points[i] as Point, b) <= shape.widthM / 2);
  return shape.parts.some(
    (part) => inPlace(part.points, p) && !part.holes.some((h) => inPlace(h, p)),
  );
}

export function toDraft(shape: ZoneShape): Draft {
  const at = { part: 0, hole: null };
  if (shape.kind === 'circle')
    return {
      kind: 'circle',
      parts: [{ points: [{ lat: shape.lat, lon: shape.lon }], holes: [] }],
      radiusM: shape.radiusM,
      widthM: 0,
      at,
    };
  if (shape.kind === 'line')
    return {
      kind: 'line',
      parts: [{ points: shape.points, holes: [] }],
      radiusM: 0,
      widthM: shape.widthM,
      at,
    };
  return { kind: 'polygon', parts: shape.parts, radiusM: 0, widthM: 0, at };
}

/** A line's route is drawn from its second point, and is one from there. */
const MIN_ROUTE = 2;
/** The least radius or width the contract takes. */
const MIN_METRES = 1;

/** The parts with rings of at least `least` corners; a part whose outline is shorter goes. */
function partsFrom(draft: Draft, least: number): Part[] {
  return draft.parts
    .filter((p) => p.points.length >= least)
    .map((p) => ({ points: p.points, holes: p.holes.filter((h) => h.length >= least) }));
}

/** Whether a polygon draft has a ring begun but short of a shape: one or two corners, or holes
 * with no outline round them. A ring with no corners yet is a new area or hole and counts for
 * nothing. */
export function isUnfinished(draft: Draft): boolean {
  if (draft.kind !== 'polygon') return false;
  const begun = (ring: Point[]) => ring.length > 0 && ring.length < MIN_RING;
  return draft.parts.some(
    (p) =>
      begun(p.points) ||
      p.holes.some(begun) ||
      (p.points.length === 0 && p.holes.some((h) => h.length > 0)),
  );
}

/** The shape a save sends, or null while the draft is not one yet. A polygon with a ring still
 * being drawn is not one: leaving that ring out would save the zone without it, unannounced. */
export function toShape(draft: Draft): ZoneShape | null {
  const centre = draft.parts[0]?.points[0];
  if (draft.kind === 'circle')
    return centre && draft.radiusM >= MIN_METRES
      ? { kind: 'circle', lat: centre.lat, lon: centre.lon, radiusM: draft.radiusM }
      : null;
  const route = draft.parts[0]?.points ?? [];
  if (draft.kind === 'line')
    return route.length >= MIN_ROUTE && draft.widthM >= MIN_METRES
      ? { kind: 'line', points: route, widthM: draft.widthM }
      : null;
  if (isUnfinished(draft)) return null;
  const parts = partsFrom(draft, MIN_RING);
  return parts.length ? { kind: 'polygon', parts } : null;
}

/** What the map draws while drawing: the shape, with its rings from their second corner. */
export function sketchOf(draft: Draft): ZoneShape | null {
  if (draft.kind === 'circle') return toShape(draft);
  const route = draft.parts[0]?.points ?? [];
  if (draft.kind === 'line')
    return route.length >= MIN_ROUTE ? { kind: 'line', points: route, widthM: draft.widthM } : null;
  const parts = partsFrom(draft, 2);
  return parts.length ? { kind: 'polygon', parts } : null;
}

export const ringAt = (draft: Draft, at: At = draft.at): Point[] => {
  const part = draft.parts[at.part] ?? NO_PART;
  return (at.hole === null ? part.points : part.holes[at.hole]) ?? [];
};

/** Every ring of a polygon draft, outline then holes, part by part. */
export const ringsOf = (draft: Draft): At[] =>
  draft.parts.flatMap((p, part) => [
    { part, hole: null },
    ...p.holes.map((_, hole) => ({ part, hole })),
  ]);

function withRing(draft: Draft, at: At, edit: (ring: Point[]) => Point[]): Draft {
  const parts = draft.parts.map((p, i) =>
    i !== at.part
      ? p
      : at.hole === null
        ? { ...p, points: edit(p.points) }
        : { ...p, holes: p.holes.map((h, j) => (j === at.hole ? edit(h) : h)) },
  );
  return { ...draft, parts };
}

/** A click on the map: the next corner of the ring being drawn or of the route, or a circle's
 * centre when it has none. */
export function addPoint(draft: Draft, point: Point, radiusM: number): Draft {
  if (draft.kind !== 'circle') return withRing(draft, draft.at, (r) => [...r, point]);
  return draft.parts[0]?.points.length
    ? draft
    : { ...draft, parts: [{ points: [point], holes: [] }], radiusM };
}

export const movePoint = (draft: Draft, at: At, index: number, point: Point): Draft =>
  withRing(draft, at, (r) => r.map((p, i) => (i === index ? point : p)));

export const dropPoint = (draft: Draft, at: At, index: number): Draft =>
  withRing(draft, at, (r) => r.filter((_, i) => i !== index));

const withHoles = (draft: Draft, part: number, edit: (holes: Point[][]) => Point[][]): Draft => ({
  ...draft,
  parts: draft.parts.map((p, i) => (i === part ? { ...p, holes: edit(p.holes) } : p)),
});

/** The finished ring of a polygon a click lands in, other than the one being drawn: a hole before
 * the outline round it. Null when it lands in the one being drawn or in none, and while the one
 * being drawn is unfinished, as a new hole's corners land inside its outline. */
export function ringUnder(draft: Draft, p: Point): At | null {
  if (ringAt(draft).length < MIN_RING) return null;
  const done = (ring: Point[]) => ring.length >= MIN_RING && inPlace(ring, p);
  const hit =
    ringsOf(draft).find((at) => at.hole !== null && done(ringAt(draft, at))) ??
    ringsOf(draft).find((at) => at.hole === null && done(ringAt(draft, at)));
  return !hit || (hit.part === draft.at.part && hit.hole === draft.at.hole) ? null : hit;
}

/** A new part, drawn next. */
export const addPart = (draft: Draft): Draft => ({
  ...draft,
  parts: [...draft.parts, NO_PART],
  at: { part: draft.parts.length, hole: null },
});

/** A new hole in the part being drawn, drawn next. */
export function addHole(draft: Draft): Draft {
  const part = draft.at.part;
  const hole = draft.parts[part]?.holes.length ?? 0;
  return { ...withHoles(draft, part, (hs) => [...hs, []]), at: { part, hole } };
}

/** The ring being drawn goes, a part with its holes; drawing moves to the part's or the first outline. */
export function dropRing(draft: Draft): Draft {
  const { part, hole } = draft.at;
  if (hole !== null)
    return {
      ...withHoles(draft, part, (hs) => hs.filter((_, j) => j !== hole)),
      at: { part, hole: null },
    };
  const parts = draft.parts.filter((_, i) => i !== part);
  return { ...draft, parts: parts.length ? parts : [NO_PART], at: { part: 0, hole: null } };
}

/** A radius a person would type: whole metres, tens past a hundred. */
export const roundRadius = (metres: number) =>
  Math.max(1, metres < 100 ? Math.round(metres) : Math.round(metres / 10) * 10);
