// Several units' tracks on one map, each in its own hue, and a dot per unit at one moment.

import * as maplibregl from 'maplibre-gl';
import { useEffect, useRef } from 'react';
import type { TrackPoint } from '@/api';
import { EDGE, LAYER_COLOR, type Theme, useRedraw } from './map';
import { nearestFix } from './track-math';

/** One unit's track; `color` is any CSS colour, the theme's oklch tokens included. */
export type Line = { id: string; points: TrackPoint[]; color: string };
export type Dot = {
  id: string;
  lat: number;
  lon: number;
  color: string;
  title: string;
  /** Drawn larger and over the others. */
  picked?: boolean;
  onClick?: () => void;
};

const SOURCE = 'lines';
const HIT = `${SOURCE}-hit`;

/**
 * MapLibre does not parse oklch, so a token is painted once on a pixel and read back as hex.
 * shortcut: read on each draw, so a palette switch shows after the next theme change or reload.
 */
function hexOf(css: string): string {
  const value = css.startsWith('var(')
    ? getComputedStyle(document.documentElement).getPropertyValue(css.slice(4, -1)).trim()
    : css;
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  if (!ctx || !value) return LAYER_COLOR.light.neutral;
  ctx.fillStyle = value;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return `#${[r, g, b].map((n) => (n ?? 0).toString(16).padStart(2, '0')).join('')}`;
}

export function useLines(map: maplibregl.Map | null, theme: Theme, lines: Line[]) {
  useRedraw(map, () => {
    if (!map) return;
    const data = {
      type: 'FeatureCollection' as const,
      features: lines.map((line) => ({
        type: 'Feature' as const,
        properties: { id: line.id, color: hexOf(line.color) },
        geometry: {
          type: 'LineString' as const,
          coordinates: line.points.map(
            (p) => [p.position.longitude, p.position.latitude] as [number, number],
          ),
        },
      })),
    };
    const source = map.getSource(SOURCE) as maplibregl.GeoJSONSource | undefined;
    if (source) return source.setData(data);
    map.addSource(SOURCE, { type: 'geojson', data });
    map.addLayer({
      id: `${SOURCE}-line`,
      type: 'line',
      source: SOURCE,
      paint: { 'line-color': ['get', 'color'], 'line-width': 3, 'line-opacity': 0.85 },
      layout: { 'line-cap': 'round', 'line-join': 'round' },
    });
    // Unseen and wide, so a pointer need not land on the three pixels of the line itself.
    map.addLayer({
      id: HIT,
      type: 'line',
      source: SOURCE,
      paint: { 'line-color': LAYER_COLOR[theme].neutral, 'line-width': 16, 'line-opacity': 0 },
    });
  }, [lines, theme]);
}

/** A point on one of the lines: whose, the moment of the fix nearest the pointer, and where. */
export type LinePoint = { id: string; at: number; lat: number; lon: number };

/** The pointer over any of the lines names the fix nearest it on that unit's track; a click picks it. */
export function useLinesPointer(
  map: maplibregl.Map | null,
  lines: Line[],
  onHover?: (point: LinePoint | null) => void,
  onPick?: (point: LinePoint) => void,
) {
  const latest = useRef({ lines, onHover, onPick });
  latest.current = { lines, onHover, onPick };
  const on = Boolean(onHover || onPick);
  useEffect(() => {
    if (!map || !on) return;
    const at = (e: maplibregl.MapLayerMouseEvent): LinePoint | null => {
      const id = e.features?.[0]?.properties?.id;
      const points = latest.current.lines.find((l) => l.id === id)?.points ?? [];
      const fix = points[nearestFix(points, e.lngLat.lng, e.lngLat.lat)];
      return fix
        ? { id, at: Date.parse(fix.at), lat: fix.position.latitude, lon: fix.position.longitude }
        : null;
    };
    const move = (e: maplibregl.MapLayerMouseEvent) => {
      map.getCanvas().style.cursor = 'pointer';
      latest.current.onHover?.(at(e));
    };
    const leave = () => {
      map.getCanvas().style.cursor = '';
      latest.current.onHover?.(null);
    };
    const click = (e: maplibregl.MapLayerMouseEvent) => {
      const point = at(e);
      if (point) latest.current.onPick?.(point);
    };
    map.on('mousemove', HIT, move);
    map.on('mouseleave', HIT, leave);
    map.on('click', HIT, click);
    return () => {
      map.off('mousemove', HIT, move);
      map.off('mouseleave', HIT, leave);
      map.off('click', HIT, click);
      latest.current.onHover?.(null);
      map.getCanvas().style.cursor = '';
    };
  }, [map, on]);
}

/** A marker per dot, kept and moved in place: a dot is redrawn on every frame of a playback. */
export function useDots(map: maplibregl.Map | null, dots: Dot[]) {
  const held = useRef(new Map<string, maplibregl.Marker>());
  useEffect(() => {
    if (!map) return;
    const seen = new Set<string>();
    for (const dot of dots) {
      seen.add(dot.id);
      let marker = held.current.get(dot.id);
      if (!marker) {
        const el = document.createElement('button');
        el.type = 'button';
        // Before the marker takes it: maplibre adds classes of its own, which must stay.
        el.className = 'cursor-pointer rounded-full';
        el.style.boxShadow = EDGE;
        marker = new maplibregl.Marker({ element: el }).setLngLat([dot.lon, dot.lat]).addTo(map);
        held.current.set(dot.id, marker);
      }
      marker.setLngLat([dot.lon, dot.lat]);
      const el = marker.getElement();
      const px = dot.picked ? '16px' : '12px';
      el.style.width = px;
      el.style.height = px;
      el.style.zIndex = dot.picked ? '1' : '';
      el.style.background = dot.color;
      el.title = dot.title;
      el.setAttribute('aria-label', dot.title);
      el.onclick = dot.onClick ?? null;
    }
    for (const [id, marker] of held.current)
      if (!seen.has(id)) {
        marker.remove();
        held.current.delete(id);
      }
  }, [map, dots]);
  useEffect(
    () => () => {
      for (const marker of held.current.values()) marker.remove();
      held.current.clear();
    },
    [],
  );
}
