// What a track carries besides its line: where it starts and ends, marks on it, and a pointer that
// reads it by time. All DOM markers, so they wear the theme's own tokens in light and dark alike.

import * as maplibregl from 'maplibre-gl';
import { type ReactElement, useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import type { TrackPoint } from '@/api';
import { CircleParking, FinishFlag, StartFlag, TriangleExclamationPoint } from '@/components/icons';
import { TIP_ABOVE } from '@/components/ui/tip';
import type { Tone } from '@/components/ui/tone';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { EDGE, frame, TONE_CSS } from './map';
import { groupNear } from './overlap';
import { nearestFix } from './track-math';

export interface Mark {
  lat: number;
  lon: number;
  tone: Tone;
  title?: string;
  onClick?: () => void;
  /** An event, drawn as the event glyph in its tone; a place the unit stood, as a parking sign. */
  kind?: 'event' | 'stop';
}

/** The invisible wide line over a track that the pointer finds it by. */
const HIT_LAYER = 'track-hit';

/** Event marks nearer than this many pixels draw as one, with their count. */
const CROWD_PX = 18;
/** From this zoom a crowd stands side by side instead: events at one place never part by zooming. */
const FAN_ZOOM = 17;
const FAN_PX = 28;
/** The most pressing tone first: a crowd of events wears the first of these among them. */
const RANK: Tone[] = ['danger', 'warning', 'info', 'accent', 'success', 'neutral'];

const COUNT =
  'absolute -top-1.5 -right-1.5 min-w-4 rounded-full bg-primary px-1 text-center text-micro leading-4 font-semibold text-primary-foreground tabular-nums ring-1 ring-card';

/** A marker element holding an icon; `drop` frees its React root once the marker is gone. */
function badge(icon: ReactElement, className: string, title?: string, clickable = false) {
  const el = document.createElement(clickable ? 'button' : 'div');
  if (clickable) (el as HTMLButtonElement).type = 'button';
  el.className = cn('group grid place-items-center rounded-full hover:z-10', className);
  el.style.boxShadow = EDGE;
  if (title) {
    el.setAttribute('aria-label', title);
    const tip = document.createElement('span');
    tip.className = TIP_ABOVE;
    tip.textContent = title;
    el.append(tip);
  }
  const glyph = document.createElement('span');
  glyph.className = 'grid place-items-center';
  el.prepend(glyph);
  const root = createRoot(glyph);
  root.render(icon);
  // Unmounting during React's own commit warns; by then the marker is off the map anyway.
  return { el, drop: () => setTimeout(() => root.unmount()) };
}

/** A start and an end mark on a track of two fixes or more: a green flag, and a chequered one. */
export function useTrackEnds(map: maplibregl.Map | null, points: TrackPoint[], on: boolean) {
  useEffect(() => {
    const first = points[0];
    const last = points.at(-1);
    if (!map || !on || !first || !last || points.length < 2) return;
    // White discs in both themes: a chequered flag is black on white by nature, and the start
    // matches it so the two read as a pair.
    const start = badge(
      <StartFlag className="size-4" />,
      'size-6 bg-white text-success [--pole:var(--color-neutral-900)]',
    );
    start.el.title = m.common_term_start();
    const end = badge(<FinishFlag className="size-4" />, 'size-6 bg-white text-neutral-900');
    end.el.title = m.common_term_end();
    const made = [
      new maplibregl.Marker({ element: start.el })
        .setLngLat([first.position.longitude, first.position.latitude])
        .addTo(map),
      new maplibregl.Marker({ element: end.el })
        .setLngLat([last.position.longitude, last.position.latitude])
        .addTo(map),
    ];
    return () => {
      for (const marker of made) marker.remove();
      start.drop();
      end.drop();
    };
  }, [map, points, on]);
}

/** The event glyph on a disc of its tone; the glyph takes the card's colour, which reads on both. */
function eventBadge(tone: Tone, title: string | undefined, clickable = false) {
  const made = badge(
    <TriangleExclamationPoint className="size-3 -translate-y-px" strokeWidth={2.5} />,
    'size-5 cursor-pointer',
    title,
    clickable,
  );
  made.el.style.background = TONE_CSS[tone];
  made.el.style.color = 'var(--color-card)';
  return made;
}

function single(mark: Mark) {
  const clickable = Boolean(mark.onClick);
  const made =
    mark.kind === 'stop'
      ? badge(<CircleParking className="size-5" />, 'bg-card text-info', mark.title, clickable)
      : mark.kind === 'event'
        ? eventBadge(mark.tone, mark.title, clickable)
        : null;
  const el = made?.el ?? document.createElement(clickable ? 'button' : 'div');
  if (!made) {
    if (clickable) (el as HTMLButtonElement).type = 'button';
    el.className = 'size-3 rounded-full';
    el.style.cssText = `background: ${TONE_CSS[mark.tone]}; box-shadow: ${EDGE}`;
    if (mark.title) el.title = mark.title;
  }
  if (mark.title) el.setAttribute('aria-label', mark.title);
  else if (clickable)
    el.setAttribute(
      'aria-label',
      mark.kind === 'event'
        ? m.common_term_event()
        : mark.kind === 'stop'
          ? m.common_badge_parked()
          : m.common_term_position(),
    );
  el.style.cursor = mark.onClick ? 'pointer' : '';
  if (mark.onClick) el.onclick = mark.onClick;
  return { el, drop: made?.drop, at: mark };
}

/** Events too close to tell apart: the most pressing one's glyph with their count; a click zooms in. */
function crowd(map: maplibregl.Map, marks: Mark[], covered: () => number) {
  const tone = RANK.find((t) => marks.some((k) => k.tone === t)) ?? 'neutral';
  const made = eventBadge(tone, marks.map((k) => k.title ?? '').join('\n'), true);
  made.el.setAttribute('aria-label', m.common_tip_event_crowd({ count: marks.length }));
  const count = document.createElement('span');
  count.className = COUNT;
  count.textContent = String(marks.length);
  made.el.append(count);
  made.el.onclick = () =>
    frame(
      map,
      marks.map((k) => [k.lon, k.lat]),
      { padding: 96, maxZoom: FAN_ZOOM + 1, duration: 400, covered: covered() },
    );
  return { ...made, at: marks[0] as Mark };
}

function fan(marks: Mark[]) {
  return marks.map((mark, i) => ({
    ...single(mark),
    offset: [(i - (marks.length - 1) / 2) * FAN_PX, 0] as [number, number],
  }));
}

/** Events as their glyph in their tone and stops as parking signs, each opening what it marks. */
export function useMarks(map: maplibregl.Map | null, marks: Mark[], covered = 0) {
  // Read on a click: a pane opening or closing must not redraw the marks.
  const cover = useRef(covered);
  cover.current = covered;
  useEffect(() => {
    if (!map) return;
    let made: { el: HTMLElement; drop?: () => void; marker: maplibregl.Marker }[] = [];
    const clear = () => {
      for (const { marker, drop } of made) {
        marker.remove();
        drop?.();
      }
    };
    const draw = () => {
      clear();
      const events = marks.filter((k) => k.kind === 'event');
      const near = groupNear(
        events.map((k) => ({ item: k, ...map.project([k.lon, k.lat]) })),
        CROWD_PX,
      );
      const close = map.getZoom() >= FAN_ZOOM;
      const drawn: { el: HTMLElement; drop?: () => void; at: Mark; offset?: [number, number] }[] = [
        ...marks.filter((k) => k.kind !== 'event').map(single),
        ...near.flatMap((g) =>
          g.length === 1
            ? [single(g[0] as Mark)]
            : close
              ? fan(g)
              : [crowd(map, g, () => cover.current)],
        ),
      ];
      made = drawn.map((d) => ({
        ...d,
        marker: new maplibregl.Marker({ element: d.el, offset: d.offset })
          .setLngLat([d.at.lon, d.at.lat])
          .addTo(map),
      }));
    };
    draw();
    map.on('zoomend', draw);
    return () => {
      map.off('zoomend', draw);
      clear();
    };
  }, [map, marks]);
}

/** The pointer over the track names the moment of the fix nearest it; a click pins that moment. */
export function useTrackPointer(
  map: maplibregl.Map | null,
  points: TrackPoint[],
  onHover?: (at: number | null) => void,
  onPick?: (at: number) => void,
) {
  const hover = useRef(onHover);
  hover.current = onHover;
  const pick = useRef(onPick);
  pick.current = onPick;
  const on = Boolean(onHover || onPick);
  const track = useRef(points);
  track.current = points;
  useEffect(() => {
    if (!map || !on) return;
    const at = (e: maplibregl.MapLayerMouseEvent) => {
      const fix = track.current[nearestFix(track.current, e.lngLat.lng, e.lngLat.lat)];
      return fix ? Date.parse(fix.at) : null;
    };
    const move = (e: maplibregl.MapLayerMouseEvent) => {
      map.getCanvas().style.cursor = 'pointer';
      hover.current?.(at(e));
    };
    const leave = () => {
      map.getCanvas().style.cursor = '';
      hover.current?.(null);
    };
    const click = (e: maplibregl.MapLayerMouseEvent) => {
      const t = at(e);
      if (t !== null) pick.current?.(t);
    };
    map.on('mousemove', HIT_LAYER, move);
    map.on('mouseleave', HIT_LAYER, leave);
    map.on('click', HIT_LAYER, click);
    return () => {
      map.off('mousemove', HIT_LAYER, move);
      map.off('mouseleave', HIT_LAYER, leave);
      map.off('click', HIT_LAYER, click);
      hover.current?.(null);
      map.getCanvas().style.cursor = '';
    };
  }, [map, on]);
}
