// The span as one bar: trips as bands or a trip's speed as its body, tasks as ticks, the scope as a shaded stretch and the
// playhead over all of it. A click moves the playhead; a drag picks a scope, or scrubs without one.

import { useId, useMemo, useRef, useState } from 'react';
import { atExact } from '@/format';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';

export type Range = { from: number; to: number };
export type Tick = { id: string; at: number; title: string };
/** Something kept along the bar: a still at its second, or a clip over its stretch. */
export type Kept = { id: string; from: number; to: number; title: string };
/** One speed reading along the bar. */
export type Sample = { at: number; v: number };

/** The bar's drawing box; the SVG stretches it, so only the proportions matter. */
const VW = 1000;
const VH = 100;

/** The speed along the span as a closed area, highest reading near the top of the bar. */
export function profilePath(samples: Sample[], span: Range): string {
  const length = Math.max(span.to - span.from, 1);
  const top = Math.max(...samples.map((p) => p.v), 1);
  const x = (at: number) =>
    ((Math.min(Math.max(at, span.from), span.to) - span.from) / length) * VW;
  const y = (v: number) => VH - (Math.max(v, 0) / top) * (VH * 0.85);
  const first = samples[0];
  const last = samples.at(-1);
  if (!first || !last) return '';
  const line = samples.map((p) => `L${x(p.at).toFixed(1)},${y(p.v).toFixed(1)}`).join('');
  return `M${x(first.at).toFixed(1)},${VH}${line}L${x(last.at).toFixed(1)},${VH}Z`;
}

/** Under this many pixels a press is a click, not a drag. */
const DRAG_PX = 6;

/** Keeps a moment inside a range. */
export const clampTo = (range: Range, t: number): number =>
  Math.min(Math.max(t, range.from), range.to);

/** The moment a slider key asks for inside `range`, or null for a key the slider leaves alone. */
export function keySeek(key: string, t: number, range: Range): number | null {
  const length = Math.max(range.to - range.from, 1);
  const step = length / 100;
  const page = length / 10;
  switch (key) {
    case 'ArrowRight':
    case 'ArrowUp':
      return clampTo(range, t + step);
    case 'ArrowLeft':
    case 'ArrowDown':
      return clampTo(range, t - step);
    case 'PageUp':
      return clampTo(range, t + page);
    case 'PageDown':
      return clampTo(range, t - page);
    case 'Home':
      return range.from;
    case 'End':
      return range.to;
    default:
      return null;
  }
}

export function Scrubber({
  span,
  trips,
  ticks = [],
  profile,
  bands = [],
  loaded,
  tone,
  t,
  scope,
  onSeek,
  onScope,
  onTick,
  marks = [],
  onMark,
}: {
  /** Kept stills and clips, drawn small along the bar's foot. */
  marks?: Kept[];
  onMark?: (mark: Kept) => void;
  span: Range;
  trips: Range[];
  ticks?: Tick[];
  /** Speed along the span, drawn as the bar's body in place of the trip bands; ticks then run its height. */
  profile?: Sample[];
  /** Stretches shaded the bar's full height under the trips, such as what a camera's card holds. */
  bands?: Range[];
  /** What a player has loaded off the card, lighter than the trips over it, growing as it lands. */
  loaded?: Range | null;
  /** The trips' hue in place of the accent, for a bar that stands for one of several units. */
  tone?: string;
  t: number;
  scope: Range | null;
  onSeek: (t: number) => void;
  /** Without it a drag along the bar scrubs the playhead instead of picking a scope. */
  onScope?: (scope: Range) => void;
  onTick?: (tick: Tick) => void;
}) {
  const bar = useRef<HTMLDivElement>(null);
  const played = useId();
  const [drag, setDrag] = useState<{ x0: number; x: number } | null>(null);
  const length = Math.max(span.to - span.from, 1);
  const range = scope ?? span;
  const shown = clampTo(range, t);
  const pct = (at: number) => `${(Math.min(Math.max(at - span.from, 0), length) / length) * 100}%`;
  const width = (r: Range) =>
    `${(Math.max(Math.min(r.to, span.to) - Math.max(r.from, span.from), 0) / length) * 100}%`;
  const area = useMemo(() => (profile?.length ? profilePath(profile, span) : ''), [profile, span]);
  const timeAt = (clientX: number) => {
    const box = bar.current?.getBoundingClientRect();
    if (!box) return span.from;
    const f = Math.min(Math.max((clientX - box.left) / box.width, 0), 1);
    return span.from + f * length;
  };
  const shaded =
    onScope && drag && Math.abs(drag.x - drag.x0) >= DRAG_PX
      ? {
          from: Math.min(timeAt(drag.x0), timeAt(drag.x)),
          to: Math.max(timeAt(drag.x0), timeAt(drag.x)),
        }
      : scope;

  return (
    <div
      ref={bar}
      onPointerDown={(e) => {
        if (e.button !== 0 || (e.target as HTMLElement).dataset.tick) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        setDrag({ x0: e.clientX, x: e.clientX });
      }}
      onPointerMove={(e) => {
        if (!drag) return;
        setDrag({ ...drag, x: e.clientX });
        if (!onScope) onSeek(timeAt(e.clientX));
      }}
      onPointerCancel={() => setDrag(null)}
      onPointerUp={(e) => {
        if (!drag) return;
        if (Math.abs(e.clientX - drag.x0) < DRAG_PX) onSeek(timeAt(e.clientX));
        else if (onScope && shaded) {
          onScope(shaded);
          onSeek(shaded.from);
        }
        setDrag(null);
      }}
      className="relative h-control flex-1 cursor-pointer touch-none rounded-md bg-muted select-none"
    >
      {profile?.length ? (
        <svg
          viewBox={`0 0 ${VW} ${VH}`}
          preserveAspectRatio="none"
          aria-hidden
          className="pointer-events-none absolute inset-0 size-full overflow-hidden rounded-md"
        >
          <defs>
            <clipPath id={played}>
              <rect
                x="0"
                y="0"
                height={VH}
                width={(Math.min(Math.max(t - span.from, 0), length) / length) * VW}
              />
            </clipPath>
          </defs>
          <path d={area} className="fill-accent/20" />
          <path d={area} className="fill-accent/55" clipPath={`url(#${played})`} />
        </svg>
      ) : null}
      {bands.map((band) => (
        <span
          key={`b${band.from}`}
          className="absolute inset-y-0 bg-foreground/15"
          style={{ left: pct(band.from), width: width(band) }}
        />
      ))}
      {loaded ? (
        <span
          className="absolute inset-y-0 bg-accent/20"
          style={{ left: pct(loaded.from), width: width(loaded) }}
        />
      ) : null}
      {(profile?.length ? [] : trips).map((trip) => (
        <span
          key={trip.from}
          className="absolute inset-y-2 rounded-sm bg-accent/30"
          style={{
            left: pct(trip.from),
            width: width(trip),
            background: tone && `color-mix(in oklch, ${tone} 45%, transparent)`,
          }}
        />
      ))}
      {shaded ? (
        <span
          className="absolute inset-y-0 rounded-md bg-accent/15 ring-1 ring-accent/40 ring-inset"
          style={{ left: pct(shaded.from), width: width(shaded) }}
        />
      ) : null}
      <div
        role="slider"
        tabIndex={0}
        aria-label={m.common_tip_playback_position()}
        aria-orientation="horizontal"
        aria-valuemin={range.from}
        aria-valuemax={range.to}
        aria-valuenow={Math.round(shown)}
        aria-valuetext={atExact(new Date(shown).toISOString())}
        onKeyDown={(e) => {
          const next = keySeek(e.key, shown, range);
          if (next === null) return;
          e.preventDefault();
          onSeek(next);
        }}
        className="absolute inset-0 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
      />
      {ticks.map((tick) => (
        <button
          type="button"
          key={tick.id}
          data-tick
          title={tick.title}
          aria-label={tick.title}
          onClick={() => onTick?.(tick)}
          className={cn(
            'absolute -translate-x-1/2 cursor-pointer rounded-full',
            profile?.length ? 'inset-y-0.5 w-1' : 'top-0.5 h-2.5 w-1.5',
            tick.at <= t ? 'bg-warning' : 'bg-warning/40',
          )}
          style={{ left: pct(tick.at) }}
        />
      ))}
      {marks.map((mark) => (
        <button
          type="button"
          key={mark.id}
          data-tick
          title={mark.title}
          aria-label={mark.title}
          onClick={() => onMark?.(mark)}
          className={cn(
            'absolute bottom-0.5 h-1.5 cursor-pointer rounded-full bg-foreground/55 hover:bg-foreground',
            mark.to > mark.from ? 'min-w-1.5' : 'w-1.5 -translate-x-1/2',
          )}
          style={{
            left: pct(mark.from),
            width: mark.to > mark.from ? width(mark) : undefined,
          }}
        />
      ))}
      <span
        className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-foreground"
        style={{ left: pct(t) }}
      />
    </div>
  );
}
