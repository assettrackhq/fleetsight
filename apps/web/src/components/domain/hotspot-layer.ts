// The densest hexagons of the fleet's events: each outlined, and its rank on a tag in its middle. The
// tag keeps its size, so a hexagon a few pixels wide on a map of the whole fleet is still found.

import * as maplibregl from 'maplibre-gl';
import { useEffect } from 'react';
import type { EventHotspot } from '@/api';
import { frame, LAYER_COLOR, useRedraw } from './map';
import type { Theme } from './map-views';
import { drawOutlines, outlines } from './zone-layer';

const TAG =
  'pointer-events-none min-w-5 rounded-full bg-danger px-1 text-center text-caption leading-5 font-semibold text-danger-foreground ring-1 ring-card';

export type Hotspots = {
  /** Densest first; none draws nothing. */
  list: EventHotspot[];
  /** The one the map moves to, one of the list or none; a new object moves it again. */
  shown: EventHotspot | null;
  /** The layers menu's switch for them. */
  on: boolean;
  toggle: (on: boolean) => void;
};
const NONE: EventHotspot[] = [];

export function useHotspotLayer(
  map: maplibregl.Map | null,
  theme: Theme,
  hotspots: Hotspots | undefined,
  covered: { current: number },
) {
  const list = hotspots?.list ?? NONE;
  const shown = hotspots?.shown;
  useRedraw(map, () => {
    const colour = LAYER_COLOR[theme].danger;
    const parts = list.map(({ corners }) => ({ points: corners, holes: [] }));
    const shape = { kind: 'polygon' as const, parts };
    if (map) drawOutlines(map, 'hotspots', outlines(parts.length ? [{ colour, shape }] : []));
  }, [list, theme]);
  useEffect(() => {
    if (!map) return;
    const tags = list.map(({ centre }, i) => {
      const el = document.createElement('span');
      el.className = TAG;
      el.textContent = String(i + 1);
      return new maplibregl.Marker({ element: el }).setLngLat(centre).addTo(map);
    });
    // Tags overlap on a map of the whole fleet; the denser place stays on top.
    tags.forEach((tag, i) => {
      tag.getElement().style.zIndex = String(tags.length - i);
    });
    return () => {
      for (const tag of tags) tag.remove();
    };
  }, [map, list]);
  useEffect(() => {
    if (!map || !shown) return;
    const corners = shown.corners.map((c): [number, number] => [c.lon, c.lat]);
    frame(map, corners, { padding: 96, maxZoom: 16, duration: 400, covered: covered.current });
  }, [map, shown, covered]);
}
