// What a map is drawn on, whether its buildings stand up, and whether it shows the zones. One
// choice for every map on the page, kept in the browser.

import type { Map as GlMap } from 'maplibre-gl';
import { useSyncExternalStore } from 'react';
import { readLocal, writeLocal } from '@/lib/persist';
import { tokenHex } from '@/styles/tokens';

export type Theme = 'light' | 'dark';
export type View = 'plain' | 'roads';

export const VIEWS: View[] = ['plain', 'roads'];

/** No API key and no tile bill: CARTO serves these for anyone. */
const PLAIN: Record<Theme, string> = {
  light: 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json',
  dark: 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json',
};
const ROADS = 'https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json';

/** OpenFreeMap carries building heights with no key and no limit; CARTO's tiles carry none. */
const BUILDINGS_TILES = 'https://tiles.openfreemap.org/planet';
const BUILDINGS = 'buildings-3d';
export const BUILDING_COLOR: Record<Theme, string> = {
  light: tokenHex('light', 'building'),
  dark: tokenHex('dark', 'building'),
};
/** How far a flat map tips when its buildings stand up, so their height can be seen at all. */
const TIP = 50;

const VIEW_KEY = 'fs.map.view';
const BUILDINGS_KEY = 'fs.map.buildings';
const ZONES_KEY = 'fs.map.zones';

let view: View = (() => {
  const stored = readLocal(VIEW_KEY, 'plain') as View;
  return VIEWS.includes(stored) ? stored : 'plain';
})();
let buildings = readLocal<string>(BUILDINGS_KEY, '0') === '1';
let zones = readLocal<string>(ZONES_KEY, '1') === '1';
let snapshot = { view, buildings, zones };
const watching = new Set<() => void>();

function tell() {
  snapshot = { view, buildings, zones };
  for (const fn of watching) fn();
}

export function setView(next: View) {
  view = next;
  writeLocal(VIEW_KEY, next);
  tell();
}

export function setBuildings(map: GlMap, on: boolean) {
  buildings = on;
  writeLocal(BUILDINGS_KEY, on ? '1' : '0');
  tell();
  if (on && map.getPitch() < 10) map.easeTo({ pitch: TIP, duration: 400 });
  if (!on) map.easeTo({ pitch: 0, duration: 400 });
}

export function setZones(on: boolean) {
  zones = on;
  writeLocal(ZONES_KEY, on ? '1' : '0');
  tell();
}

const watch = (fn: () => void) => {
  watching.add(fn);
  return () => void watching.delete(fn);
};

export const useMapLook = () => useSyncExternalStore(watch, () => snapshot);

/** Puts a map on a view. No diff: a diffed restyle skips style.load, and the console's layers
 * would not come back. */
export function restyle(map: GlMap, theme: Theme, shown: View) {
  map.setStyle(shown === 'roads' ? ROADS : PLAIN[theme], { diff: false });
}

/**
 * Buildings go under the labels and under whatever the console drew, which is every layer fed
 * from GeoJSON; the order the style's and the console's layers arrive in is not fixed.
 */
function under(map: GlMap): string | undefined {
  const sources = map.getStyle().sources;
  return map
    .getStyle()
    .layers.find(
      (l) =>
        l.type === 'symbol' || ('source' in l && sources[l.source as string]?.type === 'geojson'),
    )?.id;
}

export function drawBuildings(map: GlMap, theme: Theme, on: boolean) {
  if (map.getLayer(BUILDINGS)) map.removeLayer(BUILDINGS);
  if (!on) return;
  if (!map.getSource(BUILDINGS)) map.addSource(BUILDINGS, { type: 'vector', url: BUILDINGS_TILES });
  map.addLayer(
    {
      id: BUILDINGS,
      type: 'fill-extrusion',
      source: BUILDINGS,
      'source-layer': 'building',
      minzoom: 14,
      filter: ['!=', ['get', 'hide_3d'], true],
      paint: {
        'fill-extrusion-color': BUILDING_COLOR[theme],
        'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 0],
        'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
        'fill-extrusion-opacity': 0.85,
      },
    },
    under(map),
  );
}
