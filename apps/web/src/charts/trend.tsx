// The look every sensor chart shares: a lane per sensor on one time axis, across the whole card.
// Each lane names its sensor in its top-left corner, its range at the right edge, and its reading
// beside the ring at the cursor. The event card, a unit's day and the monitoring pane all draw
// through this file.

import {
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from 'react';
import { TIP } from '@/components/ui/tip';
import { iso, MINUTE_MS } from '@/domain/time';
import { clock, clockExact, dayClock, dayShort } from '@/format';
import { cn } from '@/lib/cn';
import type { TextSize } from '@/lib/type-scale';
import { m } from '@/paraglide/messages.js';
import { LaneLabel } from './lane-label';
import { type Ink, measure } from './measure';
import { linePath, nearest, onRuns, ownRange, timeTicks } from './svg';
import { NAV_KEYS, type Nav, usePlotNav } from './zoom';

/** The plot's own units; it stretches to its box, and the lines keep their width as it does. */
export const PLOT_W = 1000;
export const PLOT_H = 100;

export type TrendLine = {
  key: string;
  label: string;
  tone: string;
  /** Null where a message has no value for it: a gap in the line, `—` in the readout. */
  values: (number | null)[];
  unit: string;
  step: boolean;
};

const MAX_X_TICKS = 5;
/// Pixels each label adds around its text, from the classes that draw it here and in lane-label.tsx.
const CHROME = {
  /** The space between two times along the bottom. */
  tick: 24,
  /** The reading's px-1, and the 8px it sits off the ring. */
  pill: 16,
  /** The name's size-4 dot, gap-1 and pr-1, and the 8px a reading keeps from it. */
  name: 32,
  /** The range's px-0.5. */
  edge: 4,
};

/** A lane's height: an on/off sensor is a thin band, a measured one tall enough to read a shape. */
const laneHeight = (step: boolean) => (step ? 'h-5' : 'h-11');

const EDGE =
  'tabular-nums pointer-events-none absolute right-0 rounded-sm bg-card/80 px-0.5 text-micro leading-3 text-muted-foreground';

/** A reading as the lanes print it: on/off for a switch, one decimal otherwise. */
export function readout(value: number | null | undefined, unit: string, step: boolean): string {
  if (value === undefined || value === null) return '—';
  if (step) return value ? m.common_badge_on() : m.common_badge_off();
  return `${Math.round(value * 10) / 10}${unit ? ` ${unit}` : ''}`;
}

/** A lane's top or bottom value: whole once the range is wide, so an odometer does not read 76828.3. */
const edge = (v: number, r: { lo: number; hi: number }) =>
  r.hi - r.lo >= 10 ? Math.round(v) : Math.round(v * 10) / 10;

/** A time along the bottom; midnight names its day, so a view across days says where one begins. */
function tickLabel(t: { at: number; step: number }): string {
  const d = new Date(t.at);
  if (t.step >= MINUTE_MS && d.getHours() === 0 && d.getMinutes() === 0) return dayShort(iso(t.at));
  return (t.step < MINUTE_MS ? clockExact : clock)(iso(t.at));
}

/**
 * Lines over a span, one lane each against its own range, on one time axis. The cursor is the hover
 * when there is one and `at` otherwise; each lane rings its value there and prints it beside the
 * ring. Arrow keys step the cursor a point at a time. While it is pointed or stepped, a tip under
 * the lanes gives its day and time. `children` draws under the lanes and `over` above them, both
 * across all of them. With `nav` the plot is zoomed and panned in place, and a press seeks only once
 * it did not move. `onRemove` turns each lane's dot into a × on hover.
 */
export function TrendLanes({
  label,
  times,
  lines,
  span,
  at,
  hovering,
  onHover,
  onPress,
  nav,
  above,
  onRemove,
  children,
  over,
}: {
  label: string;
  times: number[];
  lines: TrendLine[];
  span: { from: number; to: number };
  at: number;
  hovering: boolean;
  onHover: (t: number | null) => void;
  /** A press on the plot, and a drag too without `nav`, for a chart that moves a play position. */
  onPress?: (t: number) => void;
  nav?: Nav;
  /** A row over the first lane, as wide as it, for marks that must line up with its times. */
  above?: ReactNode;
  onRemove?: (key: string) => void;
  children?: ReactNode;
  over?: ReactNode;
}) {
  const i = nearest(times, at);
  const widthMs = span.to - span.from;
  const x = (t: number) => (widthMs === 0 ? PLOT_W / 2 : ((t - span.from) / widthMs) * PLOT_W);
  const pct = (t: number) => `${(x(t) / PLOT_W) * 100}%`;
  const lanes = lines.map((l) => {
    const range = ownRange(l.values, PLOT_H, l.step);
    // Where the ring sits down the lane, in percent; none in a gap, where there is nothing to ring.
    const v = l.values[i];
    const y = v === undefined || v === null ? null : l.step ? 50 : (range.y(v) / PLOT_H) * 100;
    return { ...l, range, y, reading: readout(l.values[i], l.unit, l.step) };
  });
  const plot = useRef<HTMLDivElement>(null);
  // As many times along the bottom as fit without overlapping.
  const [width, setWidth] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the plot mounts with the first lane
  useEffect(() => {
    const el = plot.current;
    if (!el) return;
    const seen = new ResizeObserver(() => setWidth(el.clientWidth));
    seen.observe(el);
    return () => seen.disconnect();
  }, [lines.length > 0]);
  const found = times[i];
  // A reading drawn past the view's edge, so the line reaches it, is not one to point at.
  const cursor = found !== undefined && found >= span.from && found <= span.to ? found : undefined;
  const cursorPx = cursor === undefined ? 0 : (x(cursor) / PLOT_W) * width;
  const widest = (texts: string[], size: TextSize, ink: Ink = { tabular: true }) =>
    Math.max(0, ...texts.map((text) => measure(text, size, ink)));
  // Right of the ring a reading needs its own width; closer to the edge than that it goes left.
  const pillRoom =
    widest(
      lanes.map((l) => l.reading),
      'caption',
      { weight: 600, tabular: true },
    ) + CHROME.pill;
  const flip = cursorPx > width - pillRoom;
  // Within the reading and the range's width of the right edge, the ring covers the range.
  const ranges = lanes.flatMap((l) => [edge(l.range.hi, l.range), edge(l.range.lo, l.range)]);
  const edgeRoom = pillRoom + widest(ranges.map(String), 'micro') + CHROME.edge;
  const nearEdge = cursor !== undefined && cursorPx > width - edgeRoom;

  const timeAt = (event: PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const k = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width));
    return span.from + k * (span.to - span.from);
  };
  const tickRoom =
    widest([clockExact(iso(span.from)), dayShort(iso(span.from))], 'caption') + CHROME.tick;
  const xTicks = timeTicks(
    span.from,
    span.to,
    Math.min(MAX_X_TICKS, Math.max(2, Math.floor(width / tickRoom))),
  );
  const moving = usePlotNav(plot, span, nav, (e) => (onPress ?? onHover)(timeAt(e)));
  const key = (event: KeyboardEvent<HTMLDivElement>) => {
    if (moving?.onKey(event, cursor ?? at)) return;
    const last = times.length - 1;
    const to = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: last }[event.key];
    if (to === undefined || last < 0) return;
    event.preventDefault();
    onHover(times[Math.min(last, Math.max(0, to))] ?? null);
  };
  const svg = {
    viewBox: `0 0 ${PLOT_W} ${PLOT_H}`,
    preserveAspectRatio: 'none',
    className: 'pointer-events-none absolute inset-0 size-full',
  } as const;

  if (lanes.length === 0) return null;
  return (
    <div className="flex flex-col gap-1.5">
      {above}
      {/* The names sit over the slider rather than in it, as their × buttons may not nest in it. */}
      <div className="relative">
        <div
          ref={plot}
          role="slider"
          tabIndex={0}
          aria-label={label}
          aria-orientation="horizontal"
          aria-valuemin={0}
          aria-valuemax={Math.max(0, times.length - 1)}
          aria-valuenow={Math.max(0, i)}
          aria-valuetext={[
            clockExact(iso(found ?? at)),
            ...lanes.map((l) => `${l.label} ${l.reading}`),
          ].join(', ')}
          aria-keyshortcuts={nav ? NAV_KEYS : undefined}
          onPointerDown={(e) => {
            if (moving) return moving.onPointerDown(e);
            if (!onPress) return onHover(timeAt(e));
            e.currentTarget.setPointerCapture(e.pointerId);
            onPress(timeAt(e));
          }}
          onPointerMove={(e) => {
            if (moving?.onPointerMove(e)) return;
            if (!moving && onPress && e.currentTarget.hasPointerCapture(e.pointerId))
              onPress(timeAt(e));
            else onHover(timeAt(e));
          }}
          onPointerUp={moving?.onPointerUp}
          onDoubleClick={moving?.onDoubleClick}
          onPointerLeave={() => onHover(null)}
          onBlur={() => onHover(null)}
          onKeyDown={key}
          className={cn(
            'relative flex min-w-0 cursor-crosshair touch-pan-y flex-col gap-1.5 rounded-sm',
            'focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring',
          )}
        >
          <svg {...svg} aria-hidden="true">
            {xTicks.map((t) => (
              <line
                key={t.at}
                x1={x(t.at)}
                x2={x(t.at)}
                y1="0"
                y2={PLOT_H}
                className="stroke-border/70"
                vectorEffect="non-scaling-stroke"
              />
            ))}
            {children}
          </svg>
          {lanes.map(({ y, ...l }) => (
            <div
              key={l.key}
              className={cn('relative', laneHeight(l.step), l.step && 'rounded-sm bg-muted/70')}
            >
              <svg {...svg} aria-hidden="true">
                {l.step ? (
                  onRuns(l.values).map(([a, b]) => (
                    <rect
                      key={a}
                      x={x(times[a] ?? 0)}
                      width={Math.max(0, x(times[b] ?? span.to) - x(times[a] ?? 0))}
                      y="0"
                      height={PLOT_H}
                      fill={l.tone}
                      fillOpacity={0.75}
                    />
                  ))
                ) : (
                  <path
                    d={linePath(l.values, (k) => x(times[k] ?? 0), l.range.y, false)}
                    fill="none"
                    stroke={l.tone}
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    vectorEffect="non-scaling-stroke"
                  />
                )}
              </svg>
              {l.step || (nearEdge && y !== null && y < 42) ? null : (
                <span aria-hidden="true" className={cn(EDGE, 'top-0')}>
                  {edge(l.range.hi, l.range)}
                </span>
              )}
              {l.step || l.range.hi === l.range.lo || (nearEdge && y !== null && y > 58) ? null : (
                <span aria-hidden="true" className={cn(EDGE, 'bottom-0')}>
                  {edge(l.range.lo, l.range)}
                </span>
              )}
              {cursor === undefined || y === null ? null : (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute z-1 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 bg-card"
                  style={{ borderColor: l.tone, left: pct(cursor), top: `${y}%` }}
                />
              )}
            </div>
          ))}
          <svg {...svg} aria-hidden="true">
            {hovering && cursor !== undefined ? (
              <line
                x1={x(cursor)}
                x2={x(cursor)}
                y1="0"
                y2={PLOT_H}
                className="stroke-foreground/30"
                strokeDasharray="3 3"
                vectorEffect="non-scaling-stroke"
              />
            ) : null}
            {over}
          </svg>
          {hovering && cursor !== undefined ? (
            <span
              aria-hidden="true"
              // Slid along as the cursor nears an edge, so it never hangs outside the plot.
              className={cn(TIP, 'tabular-nums absolute top-full mt-1')}
              style={{ left: pct(cursor), translate: `${-(x(cursor) / PLOT_W) * 100}%` }}
            >
              {dayClock(iso(cursor))}
            </span>
          ) : null}
        </div>
        <div className="pointer-events-none absolute inset-x-0 top-0 flex flex-col gap-1.5">
          {lanes.map((l) => (
            <div
              key={l.key}
              className={cn(
                'relative flex',
                laneHeight(l.step),
                l.step ? 'items-center pl-0.5' : 'items-start',
              )}
            >
              <LaneLabel
                label={l.label}
                tone={l.tone}
                reading={l.reading}
                y={l.y ?? 50}
                left={cursor === undefined ? undefined : pct(cursor)}
                flip={flip}
                crowded={cursorPx < measure(l.label, 'caption') + CHROME.name}
                onRemove={onRemove ? () => onRemove(l.key) : undefined}
              />
            </div>
          ))}
        </div>
      </div>
      <div
        aria-hidden="true"
        className="tabular-nums relative h-4 text-caption text-muted-foreground"
      >
        {xTicks.map((t) => (
          <span key={t.at} className="absolute -translate-x-1/2" style={{ left: pct(t.at) }}>
            {tickLabel(t)}
          </span>
        ))}
      </div>
    </div>
  );
}
