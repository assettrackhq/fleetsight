// Zones on a map: each part filled faintly and outlined in its own colour, holes left open, a line
// as its route over a faint band its width across, and its name on one tag of that colour under its
// southern edge, or on the middle of its route. The tags are DOM markers, as the units' names are, so
// no glyphs need to come from the basemap's font server.

import { inkOn } from '@routly/contract/plain';
import * as maplibregl from 'maplibre-gl';
import { useEffect } from 'react';
import type { ZoneShape } from '@/api';
import { centreOf, cornersOf, polygonsOf, routeOf } from '@/domain/geofence';
import { useRedraw } from './map';

export type ZoneLook = { id: string; name: string; colour: string; shape: ZoneShape };

const TAG =
  'pointer-events-none whitespace-nowrap rounded px-1 text-caption leading-4 font-medium shadow-pop';

/** Pixels a zone must span on screen before its name shows: smaller, it is a speck under a tag
 * that covers the units and clusters around it. */
const NAMED_PX = 24;
/** Pixels between a zone's edge and the top of its tag. */
const TAG_GAP_PX = 4;

/** Metres the equator spans at zoom 0, over the 512 pixels of a MapLibre tile. */
const EQUATOR_M = 40_075_016.686;
const TILE_PX = 512;
/** The deepest zoom a band is scaled to; MapLibre interpolates its width between 0 and this. */
const MAX_ZOOM = 24;

/** A line's width in pixels at zoom 0, where it crosses the map: it doubles with each zoom. */
const pixelsAtZoom0 = (widthM: number, lat: number) =>
  (widthM * TILE_PX) / (EQUATOR_M * Math.cos((lat * Math.PI) / 180));

type Geometry =
  | { type: 'MultiPolygon'; coordinates: [number, number][][][] }
  | { type: 'LineString'; coordinates: [number, number][] };

/** The GeoJSON of a set of outlines, a feature each, coloured by its `colour` property; a line
 * carries `band`, its width in pixels at zoom 0. */
export function outlines(zones: { colour: string; shape: ZoneShape | null }[]) {
  return {
    type: 'FeatureCollection' as const,
    features: zones.flatMap(({ colour, shape }) => {
      if (!shape) return [];
      const geometry: Geometry =
        shape.kind === 'line'
          ? { type: 'LineString', coordinates: routeOf(shape.points) }
          : { type: 'MultiPolygon', coordinates: polygonsOf(shape) };
      const band = shape.kind === 'line' ? pixelsAtZoom0(shape.widthM, centreOf(shape).lat) : 0;
      return [{ type: 'Feature' as const, properties: { colour, band }, geometry }];
    }),
  };
}

/** A filled, outlined GeoJSON source under `id`, made on the first draw and refilled after. */
export function drawOutlines(map: maplibregl.Map, id: string, data: ReturnType<typeof outlines>) {
  const source = map.getSource(id) as maplibregl.GeoJSONSource | undefined;
  if (source) return source.setData(data);
  map.addSource(id, { type: 'geojson', data });
  // Under the outline, so a line's route is drawn over its band.
  map.addLayer({
    id: `${id}-band`,
    type: 'line',
    source: id,
    filter: ['==', ['geometry-type'], 'LineString'],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': ['get', 'colour'],
      'line-opacity': 0.2,
      'line-width': [
        'interpolate',
        ['exponential', 2],
        ['zoom'],
        0,
        ['get', 'band'],
        MAX_ZOOM,
        ['*', ['get', 'band'], 2 ** MAX_ZOOM],
      ],
    },
  });
  map.addLayer({
    id: `${id}-fill`,
    type: 'fill',
    source: id,
    paint: { 'fill-color': ['get', 'colour'], 'fill-opacity': 0.14 },
  });
  map.addLayer({
    id: `${id}-line`,
    type: 'line',
    source: id,
    paint: { 'line-color': ['get', 'colour'], 'line-width': 2 },
  });
}

type Box = [[number, number], [number, number]];

const boundsOf = (corners: [number, number][]): Box => {
  const lons = corners.map(([lon]) => lon);
  const lats = corners.map(([, lat]) => lat);
  return [
    [Math.min(...lons), Math.min(...lats)],
    [Math.max(...lons), Math.max(...lats)],
  ];
};

const ringArea = (ring: [number, number][]) =>
  Math.abs(
    ring.reduce((sum, a, i) => {
      const b = ring[(i + 1) % ring.length] as [number, number];
      return sum + a[0] * b[1] - b[0] * a[1];
    }, 0),
  );

/** A tag's place and the box its name must span to show, from the part `centreOf` picks. */
export function tagPlacement(shape: ZoneShape) {
  const { lat, lon } = centreOf(shape);
  if (shape.kind === 'line') {
    return { at: [lon, lat] as [number, number], box: boundsOf(cornersOf(shape)) };
  }
  const parts = polygonsOf(shape);
  const part = parts.reduce((a, b) => (ringArea(b[0] ?? []) > ringArea(a[0] ?? []) ? b : a));
  const box = boundsOf(part.flat());
  return { at: [lon, box[0][1]] as [number, number], box };
}

export function useZoneLayer(map: maplibregl.Map | null, zones: ZoneLook[], id = 'zones') {
  useRedraw(map, () => map && drawOutlines(map, id, outlines(zones)), [zones]);
  useEffect(() => {
    if (!map) return;
    const tags = zones.map((zone) => {
      const el = document.createElement('span');
      el.className = TAG;
      el.textContent = zone.name;
      el.style.background = zone.colour;
      el.style.color = inkOn(zone.colour);
      const { at, box } = tagPlacement(zone.shape);
      const line = zone.shape.kind === 'line';
      const tag = new maplibregl.Marker({
        element: el,
        anchor: line ? 'center' : 'top',
        offset: [0, line ? 0 : TAG_GAP_PX],
      })
        .setLngLat(at)
        .addTo(map);
      // Markers stack in document order: right after the canvas, a name sits under every unit's.
      map.getCanvas().after(el);
      return { tag, el, box };
    });
    const sized = () => {
      for (const { el, box } of tags) {
        const sw = map.project(box[0]);
        const ne = map.project(box[1]);
        const span = Math.max(Math.abs(ne.x - sw.x), Math.abs(ne.y - sw.y));
        el.style.visibility = span >= NAMED_PX ? '' : 'hidden';
      }
    };
    sized();
    map.on('zoom', sized);
    return () => {
      map.off('zoom', sized);
      for (const { tag } of tags) tag.remove();
    };
  }, [map, zones]);
}
