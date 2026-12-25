// MapLibre over the basemap the person picked: one map instance per container, restyled when the
// theme or the view changes.
// Markers are DOM elements, so they take the theme's own oklch tokens; layers need plain hex.

import type { Measurement } from '@routly/contract';
import { TOWNS_LICENCE_URL, TOWNS_URL } from '@routly/contract/plain';
import type { Map as GlMap } from 'maplibre-gl';
import * as maplibregl from 'maplibre-gl';
import mapWorker from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { type RefObject, useEffect, useRef, useState } from 'react';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useMeasurement } from '@/app/measurement';
import type { Tone } from '@/components/ui/tone';
import { m } from '@/paraglide/messages.js';
import { tokenHex } from '@/styles/tokens';
import { SMALLEST } from './map-controls';
import { drawBuildings, restyle, type Theme, useMapLook } from './map-views';

export type { Theme };

// MapLibre looks for its worker beside its own module, which Vite's dependency bundle and the
// production build both move; the bundled worker URL is handed over instead.
maplibregl.setWorkerUrl(mapWorker);

/**
 * MapLibre parses paint colours itself and does not understand oklch, so a layer gets the
 * token's plain hex from styles/tokens.ts, the mirror tokens.test.ts holds to styles/theme.css.
 */
function layerColors(theme: Theme): Record<Tone, string> {
  return {
    neutral: tokenHex(theme, 'muted-foreground'),
    info: tokenHex(theme, 'info'),
    success: tokenHex(theme, 'success'),
    warning: tokenHex(theme, 'warning'),
    danger: tokenHex(theme, 'danger'),
    accent: tokenHex(theme, 'accent'),
  };
}

export const LAYER_COLOR: Record<Theme, Record<Tone, string>> = {
  light: layerColors('light'),
  dark: layerColors('dark'),
};

/** The theme lives on <html> as an attribute, so the map watches the attribute, not React state. */
function useDocumentTheme(): Theme {
  const [theme, setTheme] = useState<Theme>(() =>
    document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light',
  );
  useEffect(() => {
    const html = document.documentElement;
    const watch = new MutationObserver(() =>
      setTheme(html.dataset.theme === 'dark' ? 'dark' : 'light'),
    );
    watch.observe(html, { attributes: true, attributeFilter: ['data-theme'] });
    return () => watch.disconnect();
  }, []);
  return theme;
}

/** The links GeoNames' licence asks for where its towns are shown. MapLibre keeps a custom credit
 *  beside the basemap's own through every restyle. */
const townsCredit = () =>
  `<a href="${TOWNS_URL}" target="_blank" rel="noreferrer">${m.parts_text_towns_credit()}</a>, ` +
  `<a href="${TOWNS_LICENCE_URL}" target="_blank" rel="noreferrer">${m.parts_text_towns_licence()}</a>`;

export interface MapOptions {
  center?: [number, number];
  zoom?: number;
  interactive?: boolean;
  scrollZoom?: boolean;
}

/** The scale bar's unit: imperial when the person reads miles, metric otherwise. */
export const scaleUnitOf = (distance: Measurement['distance']): 'metric' | 'imperial' =>
  distance === 'mi' ? 'imperial' : 'metric';

/** An error before the style ever loaded leaves the map blank; source and tile errors are partial. */
export function styleFailed(styled: boolean, event: object): boolean {
  return !styled && !('tile' in event) && !('sourceId' in event);
}

/**
 * One map for the life of the container. The returned map is null until the first style has
 * loaded, which is the point at which sources and markers may be added.
 */
export function useMap(container: RefObject<HTMLDivElement | null>, options: MapOptions = {}) {
  const [ready, setReady] = useState<GlMap | null>(null);
  const [failed, setFailed] = useState(false);
  const map = useRef<GlMap | null>(null);
  const scale = useRef<maplibregl.ScaleControl | null>(null);
  const measurement = useMeasurement();
  const scaleUnit = scaleUnitOf(measurement.distance);
  const scaleUnitRef = useRef(scaleUnit);
  scaleUnitRef.current = scaleUnit;
  const theme = useDocumentTheme();
  const look = useMapLook();
  const shown = look.view;
  const style = useRef({ theme, shown });

  // Options are read once: a map that rebuilt itself on a prop change would lose the pan.
  // biome-ignore lint/correctness/useExhaustiveDependencies: options are a snapshot by design
  useEffect(() => {
    const node = container.current;
    if (!node || map.current) return;
    let gl: GlMap;
    // Without WebGL (switched off, or blocked by the browser after the GPU lost too many contexts)
    // the map cannot be made at all; it says so in its place rather than taking the page down.
    try {
      gl = new maplibregl.Map({
        container: node,
        center: options.center ?? [12.0, 57.7],
        zoom: options.zoom ?? 9,
        interactive: options.interactive !== false,
        attributionControl: false,
      });
    } catch (error) {
      console.error(error);
      setFailed(true);
      return;
    }
    // The credits take the corner the console's buttons leave free; the scale sits under those
    // buttons, which MapControls lifts by the bar's height.
    gl.addControl(
      new maplibregl.AttributionControl({ compact: true, customAttribution: townsCredit() }),
      'bottom-left',
    );
    // MapLibre opens the credits on load; on a thumbnail they would cover the map, so they wait folded.
    if (node.clientWidth < SMALLEST)
      node.querySelector('.maplibregl-compact-show')?.classList.remove('maplibregl-compact-show');
    const scaleControl = new maplibregl.ScaleControl({
      unit: scaleUnitRef.current,
      maxWidth: 88,
    });
    gl.addControl(scaleControl, 'bottom-right');
    scale.current = scaleControl;
    let styled = false;
    const onStyle = () => {
      styled = true;
    };
    const onError = (event: maplibregl.ErrorEvent) => {
      if (styleFailed(styled, event)) setFailed(true);
    };
    const onLoad = () => setReady(gl);
    gl.on('style.load', onStyle);
    gl.on('error', onError);
    gl.on('load', onLoad);
    restyle(gl, theme, shown);
    if (options.scrollZoom === false) gl.scrollZoom.disable();
    map.current = gl;
    return () => {
      gl.off('style.load', onStyle);
      gl.off('error', onError);
      gl.off('load', onLoad);
      gl.remove();
      map.current = null;
      scale.current = null;
      setReady(null);
    };
  }, [container]);

  // A unit change updates every open map's scale bar in place; the map itself is not recreated.
  useEffect(() => {
    scale.current?.setUnit(scaleUnit);
  }, [scaleUnit]);

  // A restyle drops every source and layer the app added; drawing code listens for style.load.
  useEffect(() => {
    const was = style.current;
    if (was.theme === theme && was.shown === shown) return;
    style.current = { theme, shown };
    if (map.current) restyle(map.current, theme, shown);
  }, [theme, shown]);

  useRedraw(ready, () => ready && drawBuildings(ready, theme, look.buildings), [
    theme,
    look.buildings,
  ]);

  return { map: ready, theme, failed };
}

/** Runs `draw` now and after every restyle, which is how a layer survives the theme switch. */
export function useRedraw(map: GlMap | null, draw: () => void, deps: unknown[]) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: the deps are the caller's, spread on purpose
  useEffect(() => {
    if (!map) return;
    // Right after a restyle the new style is still on its way, and adding to it throws; its
    // style.load draws everything again anyway.
    if (map.style._loaded) draw();
    map.on('style.load', draw);
    return () => void map.off('style.load', draw);
  }, [map, ...deps]);
}

/**
 * The edge every mark on a track wears: a white ring, then a dark hairline and a soft shadow, so
 * it stays crisp on a light street map, a dark one and the satellite alike. `--edge` is in
 * styles/theme.css.
 */
export const EDGE = 'var(--edge)';

/** The moment's dot: small, solid, ringed. */
function cursorDot(): HTMLElement {
  const el = document.createElement('div');
  el.className = 'size-3 rounded-full bg-accent';
  el.style.boxShadow = EDGE;
  return el;
}

export const TONE_CSS: Record<Tone, string> = {
  neutral: 'var(--color-muted-foreground)',
  info: 'var(--color-info)',
  success: 'var(--color-success)',
  warning: 'var(--color-warning)',
  danger: 'var(--color-danger)',
  accent: 'var(--color-accent)',
};

/**
 * Puts a set of places in the frame. One place has no bounds to fit — `fitBounds` on a single
 * point goes to the highest zoom there is — so it is centred instead.
 */
export function frame(
  map: GlMap,
  seats: [number, number][],
  { padding = 64, maxZoom = 15, duration = 0, covered = 0 } = {},
): void {
  if (seats[0] === undefined) return;
  // Panes float over the map's left edge; the places go in the part still showing, unless
  // that strip is too thin to frame anything in, when they go under the panes as before.
  const room = map.getContainer().clientWidth - 2 * padding - 160;
  const under = covered <= room ? covered : 0;
  if (seats.length === 1) {
    map.easeTo({
      center: seats[0],
      zoom: Math.min(14, maxZoom),
      offset: [under / 2, 0],
      duration,
    });
    return;
  }
  const bounds = new maplibregl.LngLatBounds();
  for (const seat of seats) bounds.extend(seat);
  const around = { top: padding, bottom: padding, right: padding, left: padding + under };
  map.fitBounds(bounds, { padding: around, maxZoom, duration });
}

/**
 * Keeps one marker on `cursor`, and says whether there is one. A marker must have a position
 * before it joins the map, or maplibre reads an undefined one. `make` draws something other than
 * the dot, such as the unit's own vehicle while a trip plays.
 */
export function movePin(
  map: GlMap,
  pin: { current: maplibregl.Marker | null },
  cursor: Cursor | null | undefined,
  make: () => HTMLElement = cursorDot,
): boolean {
  if (!cursor) {
    pin.current?.remove();
    pin.current = null;
    return false;
  }
  if (!pin.current) {
    const el = make();
    // The track under the dot stays pointable, so the dot can be slid along it.
    el.style.pointerEvents = 'none';
    pin.current = new maplibregl.Marker({ element: el }).setLngLat([cursor.lon, cursor.lat]);
    pin.current.addTo(map);
  }
  pin.current.setLngLat([cursor.lon, cursor.lat]);
  const el = pin.current.getElement();
  let tag = el.querySelector('span');
  const readings = cursor.readings?.length ? cursor.readings : null;
  if (readings && !tag) {
    tag = document.createElement('span');
    el.append(tag);
  }
  if (tag && readings) {
    fillTag(tag, readings);
    // Near the right edge the label reads on the dot's other side, where it is not cut off.
    const x = map.project([cursor.lon, cursor.lat]).x;
    const flip = x + 24 + tag.offsetWidth > map.getContainer().clientWidth;
    tag.style.left = flip ? 'auto' : '';
    tag.style.right = flip ? '100%' : '';
    tag.style.margin = flip ? '0 8px 0 0' : '';
  } else tag?.remove();
  return true;
}

/**
 * A moment on the map, and what the picked sensors read then. With a heading it is a played one:
 * the unit's own vehicle stands there facing it, in place of the dot and of its live position.
 */
export type Cursor = { lat: number; lon: number; readings?: Reading[]; heading?: number };

/** One row of the label by the dot: a sensor's name and value, in its chart lane's hue if known. */
export type Reading = { name: string; value: string; tone?: string };

const PIN_TAG =
  'tabular-nums absolute top-1/2 left-full ml-2 grid -translate-y-1/2 items-center gap-x-1.5 whitespace-nowrap rounded bg-card px-1.5 py-0.5 text-caption leading-4 text-foreground shadow-pop';

/** The label as a grid, a reading a row: the hue's dot, when any reading has one, then name and value. */
function fillTag(tag: HTMLElement, readings: Reading[]) {
  const dots = readings.some((r) => r.tone);
  tag.className = `${PIN_TAG} ${dots ? 'grid-cols-[auto_auto_auto]' : 'grid-cols-[auto_auto]'}`;
  const cell = (className: string, text = '', background = '') => {
    const one = document.createElement('span');
    one.className = className;
    one.textContent = text;
    one.style.background = background;
    return one;
  };
  tag.replaceChildren(
    ...readings.flatMap((r) => [
      ...(dots ? [cell('size-1.5 rounded-full', '', r.tone)] : []),
      cell('text-muted-foreground', r.name),
      cell('font-semibold', r.value),
    ]),
  );
}

/** Whether the camera has come to rest: a place picked eases to it, and a test waits for that move. */
export function useMapIdle(map: GlMap | null): boolean {
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    if (!map) return;
    const moving = () => setIdle(false);
    const rest = () => setIdle(true);
    map.on('movestart', moving);
    map.on('idle', rest);
    map.on('moveend', rest);
    // A map that loaded and settled before the listeners arrived is already at rest.
    const frame = requestAnimationFrame(() => {
      if (map.loaded() && !map.isMoving()) rest();
    });
    return () => {
      cancelAnimationFrame(frame);
      map.off('movestart', moving);
      map.off('idle', rest);
      map.off('moveend', rest);
    };
  }, [map]);
  return idle;
}
