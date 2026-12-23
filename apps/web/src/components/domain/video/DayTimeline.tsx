// A day of one unit as an editor's timeline: what each camera's card holds, the speed and the
// events, with a selection dragged over all of it. The view zooms around the selection.

import { useRef } from 'react';
import type { SdClip } from '@/api';
import { linePath } from '@/charts/svg';
import { type Span, useWheelNav, zoomed } from '@/charts/zoom';
import { Minus, Plus } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { HOUR_MS, iso } from '@/domain/time';
import { clockExact, currentMeasurement, showSpeed } from '@/format';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { percentOf, RangeFrame, useRangeDrag } from './selection';

export type { Span };
export { zoomed };

/**
 * The width of the view and the three ways to change it. `onZoom` takes the factor the view is
 * scaled by, so 2 is out and 0.5 is in; `zoomed` is what the caller passes it to.
 */
export function ZoomBar({
  span,
  onZoom,
  onReset,
  reset,
  className,
}: {
  span: string;
  onZoom: (factor: number) => void;
  onReset: () => void;
  /** Whether the view is zoomed at all: with the whole day shown there is nothing to go back to. */
  reset: boolean;
  className?: string;
}) {
  return (
    <div className={cn('flex items-center justify-end gap-2', className)}>
      <span className="tabular-nums text-label text-muted-foreground">{span}</span>
      <div className="inline-flex h-control items-center rounded-md border border-border bg-card p-0.5">
        <Button
          variant="ghost"
          size="icon"
          className="size-control-sm"
          aria-label={m.common_button_zoom_out()}
          onClick={() => onZoom(2)}
        >
          <Minus className="size-4" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="size-control-sm"
          aria-label={m.common_button_zoom_in()}
          onClick={() => onZoom(0.5)}
        >
          <Plus className="size-4" />
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="h-control-sm px-2"
          disabled={!reset}
          onClick={onReset}
        >
          {m.common_term_day()}
        </Button>
      </div>
    </div>
  );
}

/** A lane's name, written inside the lane so the timeline keeps the whole width. */
const LANE_NAME =
  'pointer-events-none absolute inset-y-0 left-2 z-5 flex items-center text-caption font-medium text-muted-foreground';

type Lane = { n: number; name: string };
type Speed = { at: number; kmh: number };
type Mark = { at: number; label: string };

/** The speed lane's own box, in the units of its viewBox, with room left above the fastest point. */
const SPEED_W = 1000;
const SPEED_H = 40;
const SPEED_TOP = 4;
/** Below this the lane reads as a flat line: a unit that crawled did not stand still, a round
 *  value in either unit. */
const SPEED_FLOOR_KMH = 30;
const SPEED_FLOOR_MPH = 20;
const speedFloor = () => (currentMeasurement().speed === 'mph' ? SPEED_FLOOR_MPH : SPEED_FLOOR_KMH);

export function DayTimeline({
  view,
  day,
  onView,
  selection,
  onSelection,
  longest = Number.POSITIVE_INFINITY,
  lanes,
  clips,
  speed,
  marks,
}: {
  view: Span;
  day: Span;
  onView: (next: Span) => void;
  selection: Span;
  onSelection: (next: Span) => void;
  /** The longest selection a drag may make; its far edge stops there. */
  longest?: number;
  lanes: Lane[];
  clips: SdClip[];
  /** The speed lane; left out where the map beside it already shows the movement. */
  speed?: Speed[];
  marks: Mark[];
}) {
  const box = useRef<HTMLDivElement>(null);
  const width = view.to - view.from;

  // Scroll or pinch zooms around the pointer, a sideways scroll or Shift pans.
  useWheelNav(box, view, { whole: day, onView: (next) => onView(next ?? day) });
  const { left, wide } = percentOf(view);
  const { down, move, up, cancel } = useRangeDrag(box, view, selection, onSelection, longest);

  const shown = (speed ?? [])
    .filter((p) => p.at >= view.from && p.at <= view.to)
    .map((p) => ({ at: p.at, speed: showSpeed(p.kmh) }));
  /// A lane of a parked hour would otherwise scale its noise up to full height.
  const top = Math.max(speedFloor(), ...shown.map((p) => p.speed));
  /// Speed is read from zero, not from its own low: a lane whose slowest minute sits on the floor
  /// says the unit stopped when it only slowed down.
  const line = linePath(
    shown.map((p) => p.speed),
    (i) => (((shown[i]?.at ?? view.from) - view.from) / width) * SPEED_W,
    (shown) => SPEED_H - (shown / top) * (SPEED_H - SPEED_TOP),
  );
  const ticks = Array.from({ length: 7 }, (_, i) => view.from + (width * i) / 6);

  return (
    <div className="grid gap-y-1.5 text-label">
      <div
        ref={box}
        className="relative flex cursor-crosshair touch-none flex-col gap-1.5 select-none"
        onPointerDown={down('new')}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={cancel}
        onLostPointerCapture={cancel}
      >
        {lanes.map((lane) => (
          <div
            key={lane.n}
            className="relative h-control-sm overflow-hidden rounded-md bg-muted/70"
          >
            <span className={LANE_NAME}>{lane.name}</span>
            {clips
              .filter((c) => c.channel === lane.n)
              .map((c) => {
                const a = Date.parse(c.begin);
                const b = Date.parse(c.end);
                if (b < view.from || a > view.to) return null;
                return (
                  <span
                    key={`${c.channel}-${c.begin}`}
                    title={`${clockExact(c.begin)}–${clockExact(c.end)}`}
                    className="absolute inset-y-0 min-w-0.5 bg-accent/45"
                    style={{
                      left: left(Math.max(a, view.from)),
                      width: wide(Math.max(a, view.from), Math.min(b, view.to)),
                    }}
                  />
                );
              })}
          </div>
        ))}
        {speed ? (
          <div className="relative">
            <span className={LANE_NAME}>{m.common_term_speed()}</span>
            <svg
              viewBox={`0 0 ${SPEED_W} ${SPEED_H}`}
              preserveAspectRatio="none"
              className="h-10 w-full rounded-md bg-muted/40"
            >
              <title>{m.common_term_speed()}</title>
              <path
                d={line}
                fill="none"
                stroke="var(--chart-1)"
                strokeWidth={1.5}
                vectorEffect="non-scaling-stroke"
              />
            </svg>
          </div>
        ) : null}
        <div className="relative h-4">
          <span className={cn(LANE_NAME, 'text-micro')}>{m.common_term_events()}</span>
          {marks
            .filter((mark) => mark.at >= view.from && mark.at <= view.to)
            .map((mark) => (
              <span
                key={`${mark.at}-${mark.label}`}
                title={`${mark.label} · ${clockExact(iso(mark.at))}`}
                className="absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rotate-45 bg-danger"
                style={{ left: left(mark.at) }}
              />
            ))}
        </div>

        <RangeFrame view={view} selection={selection} down={down} />
      </div>

      {/* A narrow timeline, as in a pane beside the map, keeps every other time. */}
      <p className="tabular-nums @container flex justify-between text-caption text-muted-foreground">
        {ticks.map((t, i) => (
          <span key={t} className={i % 2 ? '@max-sm:hidden' : undefined}>
            {clockExact(iso(t)).slice(0, width > 3 * HOUR_MS ? 5 : 8)}
          </span>
        ))}
      </p>
    </div>
  );
}
