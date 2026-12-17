// Zooming and panning a time view, for every chart that has one: the maths, and the pointer, wheel
// and keys of a plot that is navigated in place.

import { type KeyboardEvent, type PointerEvent, type RefObject, useEffect, useRef } from 'react';
import { MINUTE_MS } from '@/domain/time';

export type Span = { from: number; to: number };

/** The narrowest view unless a chart names its own: a minute across the whole width. */
const MIN_VIEW_MS = MINUTE_MS;
/** Below this many pixels a press that moved is still a click. */
const DRAG_PX = 4;
/** What a key press scales the view by: + halves it, − doubles it. */
const KEY_FACTOR = 2;
/** What a Shift+arrow pans by, as a share of the view. */
const KEY_PAN = 0.25;
/** How far the view scales per pixel of wheel: a mouse notch (100 px) by about a fifth. */
const WHEEL_RATE = 0.002;
/** A pinch sends small deltas, so it scales faster per pixel. */
const PINCH_RATE = 0.01;
/** The pixels a wheel line stands for, where a browser counts lines (Firefox). */
const LINE_PX = 16;

/**
 * The view scaled by a factor around a moment that stays under the pointer, kept inside `whole`, no
 * narrower than `min` and no wider than `max`.
 */
export function zoomed(
  view: Span,
  factor: number,
  at: number,
  whole: Span,
  min = MIN_VIEW_MS,
  max = Number.POSITIVE_INFINITY,
): Span {
  const most = Math.min(whole.to - whole.from, max);
  const width = Math.min(most, Math.max(min, (view.to - view.from) * factor));
  const share = view.to > view.from ? (at - view.from) / (view.to - view.from) : 0;
  return panned({ from: at - share * width, to: at - share * width + width }, 0, whole);
}

/** The view moved by ms, stopped at the edges of `whole`. */
export function panned(view: Span, ms: number, whole: Span): Span {
  const width = view.to - view.from;
  const from = Math.min(whole.to - width, Math.max(whole.from, view.from + ms));
  return { from, to: from + width };
}

/**
 * The view a play position keeps in sight: when it leaves the view, the view pages along to it.
 * Only when it leaves: a view somebody panned away from the play position stays where they put it.
 */
export function followed(view: Span, before: number | null, now: number, whole: Span): Span {
  const inside = (t: number) => t >= view.from && t <= view.to;
  if (inside(now) || (before !== null && !inside(before))) return view;
  return panned(view, now > view.to ? now - view.from : now - view.to, whole);
}

/**
 * The readings a view draws, as a slice of `times`: those inside it and one either side, so a line
 * runs on to the plot's edges, and across a view zoomed in between two readings. A view past the
 * last reading keeps that one, so the plot stays there to zoom and pan back from.
 */
export function drawn(times: number[], view: Span): [number, number] {
  const first = times.findIndex((t) => t >= view.from);
  const lo = first < 0 ? times.length : first;
  const past = times.findIndex((t) => t > view.to);
  const hi = past < 0 ? times.length : past;
  return [Math.max(0, lo - 1), Math.min(times.length, hi + 1)];
}

/** Pages the view along with a play position, as `followed` says. */
export function useFollow(
  now: number | null,
  view: Span,
  whole: Span,
  onView: (next: Span) => void,
) {
  const before = useRef<number | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a move of the play position pages
  useEffect(() => {
    if (now !== null) {
      const next = followed(view, before.current, now, whole);
      if (next !== view) onView(next);
    }
    before.current = now;
  }, [now]);
}

/**
 * A plot navigated in place: the view may move inside `whole`, as narrow as `min` and as wide as
 * `max`; `null` goes back to the start.
 */
export type Nav = { whole: Span; onView: (next: Span | null) => void; min?: number; max?: number };

export const NAV_KEYS = 'ArrowLeft ArrowRight Shift+ArrowLeft Shift+ArrowRight Home End + - 0';

export type Wheel = Pick<WheelEvent, 'deltaX' | 'deltaY' | 'deltaMode' | 'shiftKey' | 'ctrlKey'>;

const same = (a: Span, b: Span) => Math.abs(a.from - b.from) < 1 && Math.abs(a.to - b.to) < 1;

/**
 * Where a wheel over a plot `px` wide takes the view, the pointer `share` of the way across it. A
 * sideways scroll, or Shift with a mouse wheel, pans; any other scroll or a pinch zooms around the
 * pointer, up or away to zoom in. `null` when the view is already as narrow or as wide as it goes,
 * so the scroll is the page's.
 */
export function wheeled(view: Span, e: Wheel, share: number, px: number, nav: Nav): Span | null {
  const unit = e.deltaMode === 1 ? LINE_PX : e.deltaMode === 2 ? px : 1;
  const across = view.to - view.from;
  if (!e.ctrlKey && (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY))) {
    const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    return panned(view, ((delta * unit) / px) * across, nav.whole);
  }
  const factor = Math.exp(e.deltaY * unit * (e.ctrlKey ? PINCH_RATE : WHEEL_RATE));
  const next = zoomed(view, factor, view.from + share * across, nav.whole, nav.min, nav.max);
  return same(next, view) ? null : next;
}

/**
 * The wheel over `ref` zooms and pans the view, as `wheeled` says. `scale` is the element whose
 * width the view spans, when that is not `ref` itself; `plainScrolls` leaves a plain vertical scroll
 * to the page, so only a pinch, Ctrl or a sideways scroll moves the view.
 */
export function useWheelNav(
  ref: RefObject<HTMLElement | null>,
  view: Span,
  nav: Nav | undefined,
  { scale, plainScrolls = false }: { scale?: string; plainScrolls?: boolean } = {},
) {
  const latest = useRef({ view, nav });
  latest.current = { view, nav };
  const bound = useRef<{ el: HTMLElement; wheel: (e: WheelEvent) => void } | null>(null);
  // Attached by hand: React's wheel listener is passive, so it could not keep the page still.
  // No dependency list: a plot that mounts after an empty first render, or is replaced, still gets
  // the listener.
  useEffect(() => {
    const el = ref.current;
    if (bound.current?.el === el) return;
    if (bound.current) {
      bound.current.el.removeEventListener('wheel', bound.current.wheel);
      bound.current = null;
    }
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      const { view: v, nav: n } = latest.current;
      if (!n) return;
      if (plainScrolls && !e.ctrlKey && !e.shiftKey && Math.abs(e.deltaX) <= Math.abs(e.deltaY))
        return;
      const r = (scale ? el.querySelector(scale) : el)?.getBoundingClientRect();
      if (!r?.width) return;
      const next = wheeled(v, e, (e.clientX - r.left) / r.width, r.width, n);
      if (!next) return;
      // Even a pan stopped at an edge keeps the scroll, or it would swipe the browser back a page.
      e.preventDefault();
      if (same(next, v)) return;
      n.onView(next);
      // Wheel events can come faster than the view renders: the next one starts from this.
      latest.current = { view: next, nav: n };
    };
    el.addEventListener('wheel', wheel, { passive: false });
    bound.current = { el, wheel };
  });
  useEffect(
    () => () => {
      const attached = bound.current;
      if (!attached) return;
      attached.el.removeEventListener('wheel', attached.wheel);
      bound.current = null;
    },
    [],
  );
}

/**
 * The wheel zooms around the pointer and a sideways scroll pans, as `useWheelNav` says; a drag pans,
 * a double click resets; + − 0 and Shift with the arrows do the same from the keyboard. `press` is a
 * click that did not move, at its moment.
 */
export function usePlotNav(
  ref: RefObject<HTMLElement | null>,
  view: Span,
  nav: Nav | undefined,
  press: (event: PointerEvent<HTMLElement>) => void,
) {
  const drag = useRef<{ x: number; start: Span; moved: boolean } | null>(null);
  useWheelNav(ref, view, nav);

  if (!nav) return null;
  return {
    onPointerDown(e: PointerEvent<HTMLElement>) {
      if (e.button !== 0) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current = { x: e.clientX, start: view, moved: false };
    },
    /** True while a drag pans, so the caller leaves the hover alone. */
    onPointerMove(e: PointerEvent<HTMLElement>) {
      const d = drag.current;
      if (!d) return false;
      if (Math.abs(e.clientX - d.x) >= DRAG_PX) d.moved = true;
      if (!d.moved) return false;
      const box = e.currentTarget.getBoundingClientRect();
      const across = d.start.to - d.start.from;
      nav.onView(panned(d.start, ((d.x - e.clientX) / box.width) * across, nav.whole));
      return true;
    },
    onPointerUp(e: PointerEvent<HTMLElement>) {
      const d = drag.current;
      drag.current = null;
      if (d && !d.moved) press(e);
    },
    onDoubleClick: () => nav.onView(null),
    /** + − 0 at the moment `at`, and Shift with an arrow; true when the key was one of them. */
    onKey(e: KeyboardEvent<HTMLElement>, at: number) {
      if (e.metaKey || e.ctrlKey || e.altKey) return false;
      const factor = { '+': 1 / KEY_FACTOR, '=': 1 / KEY_FACTOR, '-': KEY_FACTOR }[e.key];
      const pan = e.shiftKey ? { ArrowLeft: -KEY_PAN, ArrowRight: KEY_PAN }[e.key] : undefined;
      const anchor = Math.min(view.to, Math.max(view.from, at));
      if (e.key === '0') nav.onView(null);
      else if (factor) nav.onView(zoomed(view, factor, anchor, nav.whole, nav.min, nav.max));
      else if (pan) nav.onView(panned(view, pan * (view.to - view.from), nav.whole));
      else return false;
      e.preventDefault();
      return true;
    },
  };
}
