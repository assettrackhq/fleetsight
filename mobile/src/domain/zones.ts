// A zone's shape as map geometry: a circle as a ring of points, a polygon's parts with their holes,
// a line as its route with a band its width across, and the point its name sits on.
import type { Zone } from '@/api/schema';

type Shape = Zone['shape'];
type Point = { lat: number; lon: number };

/** Mean Earth radius in metres, the sphere the offsets are taken on. */
const EARTH_M = 6_371_008.8;
/** Corners a circle is drawn with: smooth at street zoom, cheap at fleet zoom. */
const CIRCLE_STEPS = 64;
/** Metres the equator spans at zoom 0, over the 512 pixels of a MapLibre tile. */
const EQUATOR_M = 40_075_016.686;
const TILE_PX = 512;

const rad = (deg: number) => (deg * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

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

// note: rings are not unwrapped across the antimeridian, so a zone straddling ±180° draws across
// the world; unwrapping the longitudes as the console does is the upgrade.
function polygonsOf(shape: Exclude<Shape, { kind: 'line' }>): [number, number][][][] {
  if (shape.kind === 'circle') {
    const ring = Array.from({ length: CIRCLE_STEPS }, (_, i) =>
      offset(shape, shape.radiusM, (360 * i) / CIRCLE_STEPS),
    );
    return [[closed(ring)]];
  }
  return shape.parts.map((part) => [closed(part.points), ...part.holes.map(closed)]);
}

/** Where a zone's name goes. note: a polygon's first outline's corner average, which can fall
 * outside a concave one; the console's largest-part centre is the upgrade when a zone shows it. */
function centreOf(shape: Shape): Point {
  if (shape.kind === 'circle') return shape;
  if (shape.kind === 'line')
    return shape.points[Math.floor((shape.points.length - 1) / 2)] as Point;
  // The contract holds a polygon to at least one part of at least three corners.
  const points = (shape.parts[0] as (typeof shape.parts)[number]).points;
  return {
    lat: points.reduce((s, p) => s + p.lat, 0) / points.length,
    lon: points.reduce((s, p) => s + p.lon, 0) / points.length,
  };
}

/** A line's width in pixels at zoom 0; the layer doubles it with each zoom. */
const bandAtZoom0 = (widthM: number, lat: number) =>
  (widthM * TILE_PX) / (EQUATOR_M * Math.cos(rad(lat)));

/** Outlines, a feature each, coloured by `colour`; a line carries `band`, its width at zoom 0. */
export function zoneOutlines(zones: Zone[]): GeoJSON.FeatureCollection {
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
          ? { type: 'LineString', coordinates: shape.points.map((p) => [p.lon, p.lat]) }
          : { type: 'MultiPolygon', coordinates: polygonsOf(shape) },
    })),
  };
}

/** One point per zone, where its name is drawn. */
export function zoneNames(zones: Zone[]): GeoJSON.FeatureCollection {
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
