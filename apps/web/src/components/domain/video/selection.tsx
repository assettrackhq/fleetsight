// A stretch of time dragged over a timeline, as History picks the footage to pull: a drag across
// makes it, its body moves it, a grip at either end stretches it, and a click makes a minute around
// the moment. What lies outside it is dimmed.

import { SECOND_MS } from '@routly/contract/plain';
import { type PointerEvent, type RefObject, useRef } from 'react';
import type { Span } from '@/charts/zoom';
import { MINUTE_MS } from '@/domain/time';
import { cn } from '@/lib/cn';

/** The shortest selection a drag leaves. */
const MIN_MS = 10 * SECOND_MS;

/** A time, and a stretch of time, as the share of the view it covers, for CSS left and width. */
export function percentOf(view: Span) {
  const width = view.to - view.from;
  return {
    left: (t: number) => `${(((t - view.from) / width) * 100).toFixed(3)}%`,
    wide: (a: number, b: number) => `${((Math.max(0, b - a) / width) * 100).toFixed(3)}%`,
  };
}

/** A minute around the moment, kept whole inside `within`: what a click on a timeline picks. */
export function minuteAround(at: number, within: Span): Span {
  const from = Math.max(within.from, Math.min(within.to - MINUTE_MS, at - MINUTE_MS / 2));
  return { from, to: Math.min(within.to, from + MINUTE_MS) };
}

type Part = 'new' | 'from' | 'to' | 'move';

/** The pointer half: `down('new')` goes on the timeline itself, the others on the frame's parts. */
export function useRangeDrag(
  box: RefObject<HTMLElement | null>,
  view: Span,
  selection: Span,
  onSelection: (next: Span) => void,
  longest = Number.POSITIVE_INFINITY,
) {
  const drag = useRef<{
    part: Part;
    pointerId: number;
    x: number;
    t: number;
    start: Span;
  } | null>(null);
  const width = view.to - view.from;
  const timeAt = (x: number) => {
    const r = box.current?.getBoundingClientRect();
    return r ? view.from + ((x - r.left) / r.width) * width : view.from;
  };
  const clamp = (t: number) => Math.min(view.to, Math.max(view.from, t));

  function down(part: Part) {
    return (e: PointerEvent<HTMLElement>) => {
      if (e.button !== 0 || !e.isPrimary) return;
      if (drag.current && drag.current.pointerId !== e.pointerId) return;
      e.stopPropagation();
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current = {
        part,
        pointerId: e.pointerId,
        x: e.clientX,
        t: clamp(timeAt(e.clientX)),
        start: selection,
      };
    };
  }
  function move(e: PointerEvent<HTMLElement>) {
    const d = drag.current;
    const r = box.current?.getBoundingClientRect();
    if (!d || d.pointerId !== e.pointerId || !r) return;
    const ms = ((e.clientX - d.x) / r.width) * width;
    const { from, to } = d.start;
    if (d.part === 'new') {
      const t = clamp(timeAt(e.clientX));
      if (Math.abs(t - d.t) >= MIN_MS)
        onSelection(
          t > d.t
            ? { from: d.t, to: Math.min(t, d.t + longest) }
            : { from: Math.max(t, d.t - longest), to: d.t },
        );
    } else if (d.part === 'move') {
      const shift = Math.min(view.to - to, Math.max(view.from - from, ms));
      onSelection({ from: from + shift, to: to + shift });
    } else if (d.part === 'from') {
      onSelection({
        from: Math.min(to - MIN_MS, Math.max(view.from, to - longest, from + ms)),
        to,
      });
    } else {
      onSelection({
        from,
        to: Math.max(from + MIN_MS, Math.min(view.to, from + longest, to + ms)),
      });
    }
  }
  function up(e: PointerEvent<HTMLElement>) {
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId) return;
    drag.current = null;
    if (d.part === 'new' && Math.abs(e.clientX - d.x) < 3) {
      onSelection(minuteAround(d.t, view));
    }
  }
  function cancel(e: PointerEvent<HTMLElement>) {
    if (drag.current?.pointerId === e.pointerId) drag.current = null;
  }
  return { down, move, up, cancel };
}

const GRIP = 'h-2/5 w-0.5 rounded-full bg-media-ink/80';
const HANDLE =
  'pointer-events-auto absolute top-0 bottom-0 z-20 grid w-2 cursor-ew-resize place-items-center bg-accent touch-none after:absolute after:-inset-x-1.5 after:inset-y-0';

/**
 * The selection over the timeline, clipped to the view so a selection wider than the zoom does not
 * spill over: framed top and bottom, and held at each end by a grip that faces outward.
 */
export function RangeFrame({
  view,
  selection,
  down,
}: {
  view: Span;
  selection: Span;
  down: ReturnType<typeof useRangeDrag>['down'];
}) {
  const { left, wide } = percentOf(view);
  const from = Math.max(selection.from, view.from);
  const to = Math.min(selection.to, view.to);
  const atStart = selection.from <= view.from;
  const atEnd = selection.to >= view.to;
  const covers = atStart && atEnd;
  return (
    <div className="pointer-events-none absolute inset-x-0 -inset-y-1 z-10 overflow-x-clip">
      <div className="absolute inset-y-0 left-0 bg-foreground/15" style={{ width: left(from) }} />
      <div className="absolute inset-y-0 right-0 bg-foreground/15" style={{ left: left(to) }} />
      <div
        className={cn(
          'absolute inset-y-0 cursor-grab border-y-2 border-accent active:cursor-grabbing',
          covers ? 'pointer-events-none' : 'pointer-events-auto',
        )}
        style={{ left: left(from), width: wide(from, to) }}
        onPointerDown={down('move')}
      />
      <span
        className={cn(HANDLE, 'rounded-l-lg', !atStart && '-translate-x-full')}
        style={{ left: left(from) }}
        onPointerDown={down('from')}
      >
        <span className={GRIP} />
      </span>
      <span
        className={cn(HANDLE, 'rounded-r-lg', atEnd && '-translate-x-full')}
        style={{ left: left(to) }}
        onPointerDown={down('to')}
      >
        <span className={GRIP} />
      </span>
    </div>
  );
}
