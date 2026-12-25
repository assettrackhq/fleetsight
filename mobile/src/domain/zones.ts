// A zone's shape as map geometry: a circle as a ring of points, a polygon's parts with their holes,
// a line as its route with a band its width across, and the point its name sits on.
import type { UnitGroup, Zone, ZoneGroup, ZoneVisit } from '@/api/schema';
import { unwrapped, wrapped } from './geo';

type Shape = Zone['shape'];
type Point = { lat: number; lon: number };
type Part = { points: Point[]; holes: Point[][] };

/** Mean Earth radius in metres, the sphere the offsets are taken on. */
const EARTH_M = 6_371_008.8;
/** Corners a circle is drawn with: smooth at street zoom, cheap at fleet zoom. */
const CIRCLE_STEPS = 64;
/** Metres the equator spans at zoom 0, over the 512 pixels of a MapLibre tile. */
const EQUATOR_M = 40_075_016.686;
const TILE_PX = 512;

const rad = (deg: number) => (deg * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

/** A polygon part in one frame, its holes beside its outline, as the server tests every edge. */
const framed = (part: Part): Part => {
  const points = unwrapped(part.points);
  return { points, holes: part.holes.map((hole) => unwrapped(hole, points[0]?.lon)) };
};

/** The point `metres` from `from` along `bearing` degrees, on the sphere. */
function offset(from: Point, metres: number, bearing: number): Point {
  const d = metres / EARTH_M;
  const t = rad(bearing);
  const p1 = rad(from.lat);
  const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(t));
  const l2 =
    rad(from.lon) +
    Math.atan2(Math.sin(t) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
  return { lat: deg(p2), lon: deg(l2) };
}

const closed = (corners: Point[]): [number, number][] => {
  const ring = corners.map((p) => [p.lon, p.lat] as [number, number]);
  return ring[0] ? [...ring, ring[0]] : ring;
};

function polygonsOf(shape: Exclude<Shape, { kind: 'line' }>): [number, number][][][] {
  if (shape.kind === 'circle') {
    const ring = unwrapped(
      Array.from({ length: CIRCLE_STEPS }, (_, i) =>
        offset(shape, shape.radiusM, (360 * i) / CIRCLE_STEPS),
      ),
    );
    return [[closed(ring)]];
  }
  return shape.parts.map(framed).map((part) => [closed(part.points), ...part.holes.map(closed)]);
}

/** Where a zone's name goes. note: a polygon's first outline's corner average, which can fall
 * outside a concave one; the console's largest-part centre is the upgrade when a zone shows it. */
function centreOf(shape: Shape): Point {
  if (shape.kind === 'circle') return shape;
  if (shape.kind === 'line')
    return shape.points[Math.floor((shape.points.length - 1) / 2)] as Point;
  // The contract holds a polygon to at least one part of at least three corners.
  const points = framed(shape.parts[0] as Part).points;
  return {
    lat: points.reduce((s, p) => s + p.lat, 0) / points.length,
    lon: wrapped(points.reduce((s, p) => s + p.lon, 0) / points.length),
  };
}

/** A line's width in pixels at zoom 0; the layer doubles it with each zoom. */
const bandAtZoom0 = (widthM: number, lat: number) =>
  (widthM * TILE_PX) / (EQUATOR_M * Math.cos(rad(lat)));

/** Outlines, a feature each, coloured by `colour`; a line carries `band`, its width at zoom 0. */
export function zoneOutlines(
  zones: readonly Pick<Zone, 'id' | 'colour' | 'shape'>[],
): GeoJSON.FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: zones.map(({ id, colour, shape }) => ({
      type: 'Feature',
      properties: {
        id,
        colour,
        band: shape.kind === 'line' ? bandAtZoom0(shape.widthM, centreOf(shape).lat) : 0,
      },
      geometry:
        shape.kind === 'line'
          ? {
              type: 'LineString',
              coordinates: unwrapped(shape.points).map((p) => [p.lon, p.lat]),
            }
          : { type: 'MultiPolygon', coordinates: polygonsOf(shape) },
    })),
  };
}

/** One point per zone, where its name is drawn. */
export function zoneNames(
  zones: readonly Pick<Zone, 'id' | 'name' | 'colour' | 'shape'>[],
): GeoJSON.FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: zones.map(({ id, name, colour, shape }) => {
      const { lat, lon } = centreOf(shape);
      return {
        type: 'Feature',
        properties: { id, name, colour },
        geometry: { type: 'Point', coordinates: [lon, lat] },
      };
    }),
  };
}

/** What a zone's shape is, for the text equivalent beside its map. */
export interface ZoneShapeFacts {
  kind: Shape['kind'];
  /** Circle only, in metres. */
  radiusM?: number;
  /** Line only, in metres. */
  widthM?: number;
  /** Points across every ring the shape is drawn from; zero for a circle. */
  points: number;
  /** Polygon only. */
  areas?: number;
  holes?: number;
}

export function zoneShapeFacts(shape: Shape): ZoneShapeFacts {
  if (shape.kind === 'circle') return { kind: 'circle', radiusM: shape.radiusM, points: 0 };
  if (shape.kind === 'line') {
    return { kind: 'line', widthM: shape.widthM, points: shape.points.length };
  }
  const holes = shape.parts.reduce((sum, part) => sum + part.holes.length, 0);
  const points = shape.parts.reduce(
    (sum, part) =>
      sum + part.points.length + part.holes.reduce((total, hole) => total + hole.length, 0),
    0,
  );
  return { kind: 'polygon', points, areas: shape.parts.length, holes };
}

/** Every corner a zone is drawn from, in the same frame as its drawn path, for the camera. */
export function zoneSeats(zone: Pick<Zone, 'shape'>): [number, number][] {
  const shape = zone.shape;
  if (shape.kind === 'circle') {
    return unwrapped([0, 90, 180, 270].map((bearing) => offset(shape, shape.radiusM, bearing))).map(
      (point) => [point.lon, point.lat],
    );
  }
  if (shape.kind === 'line') return unwrapped(shape.points).map((p) => [p.lon, p.lat]);
  return shape.parts.flatMap((part) => framed(part).points.map((p) => [p.lon, p.lat]));
}

export const UNITS_EVERY: readonly string[] = ['Every unit'];

/**
 * What a zone applies to: its unit groups by name, or every unit when it names none. A group id
 * the install no longer lists is named as unknown rather than silently dropped.
 */
export function zoneUnitApplications(
  zone: Pick<Zone, 'unitGroups'>,
  groups: readonly Pick<UnitGroup, 'id' | 'name'>[],
): string[] {
  if (zone.unitGroups.length === 0) return [...UNITS_EVERY];
  const byId = new Map(groups.map((group) => [group.id, group]));
  return zone.unitGroups.map((id) => byId.get(id)?.name ?? `Unknown unit group ${id}`);
}

/** The zone groups this zone belongs to, from its own ids and each group's member list. */
export function zoneGroupMemberships(
  zone: Pick<Zone, 'id' | 'zoneGroups'>,
  groups: readonly Pick<ZoneGroup, 'id' | 'name' | 'zoneIds'>[],
): string[] {
  const ids = new Set(zone.zoneGroups);
  for (const group of groups) if (group.zoneIds.includes(zone.id)) ids.add(group.id);
  const byId = new Map(groups.map((group) => [group.id, group]));
  return [...ids].map((id) => byId.get(id)?.name ?? `Unknown zone group ${id}`);
}

/** A visit's span so far: leftAt when the engine closed it, otherwise now. */
export const visitDurationMs = (
  visit: Pick<ZoneVisit, 'enteredAt' | 'leftAt'>,
  nowMs: number,
): number => {
  const entered = Date.parse(visit.enteredAt);
  const end = visit.leftAt === null ? nowMs : Date.parse(visit.leftAt);
  return Number.isFinite(entered) && Number.isFinite(end) ? Math.max(0, end - entered) : 0;
};

export const visitIsOpen = (visit: Pick<ZoneVisit, 'leftAt'>): boolean => visit.leftAt === null;

/** The route takes ISO instants that visits overlap; this sentence says so on screen. */
export const VISITS_OVERLAP_NOTE =
  'Visits overlapping the chosen period are included, even when they started earlier; one still inside shows its time so far.';

/** Zones narrowed to one zone group; null keeps every zone. Either side naming the other counts. */
export function zonesInGroup(
  zones: Zone[],
  groupId: string | null,
  groups: readonly Pick<ZoneGroup, 'id' | 'zoneIds'>[] = [],
): Zone[] {
  if (groupId === null) return zones;
  const group = groups.find((entry) => entry.id === groupId);
  const members = new Set(group?.zoneIds ?? []);
  return zones.filter((zone) => zone.zoneGroups.includes(groupId) || members.has(zone.id));
}
