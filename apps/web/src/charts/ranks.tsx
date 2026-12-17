// The four forms built out of plain rows rather than an axis pair: a whole split into its parts, a
// ranked list, the shape of a spread, and the move from an earlier period to this one. A spread is
// two drawings of one answer, because few enough values are better shown than counted.

import { type ReactNode, useId } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { ReportResult } from '@/api';
import { textSize } from '@/lib/type-scale';
import { m } from '@/paraglide/messages.js';
import { valueWidth } from './axis';
import { useLook } from './look';
import { AXIS, gridOf, Hint, Nothing } from './parts';
import { BARS_MOST, SLICES_MOST, type Slice, sliced } from './rows';
import { barPaint, barRadius, cssPaint, INK, Paint, rowPaint, useStyle } from './style';
import { TONES } from './tones';

type Drawn = { result: ReportResult; field?: string; before?: ReportResult };

/** The bars a spread is counted into: enough to show a shape, few enough that each one is read. */
const BINS = 8;
/** Up to this many values are drawn as themselves; past it the shape is clearer counted into bins. */
const DOTS_MOST = 40;
/** The cells a segmented meter is drawn in: enough that a fortieth of the whole is one of them. */
const METER_PIPS = 40;
/// The box a dot strip is laid out in, in its own units: a dot stays round because the box keeps its
/// shape instead of stretching to the card.
const STRIP = { w: 320, h: 88, r: 4.5 };

/** The ink a part of a whole wears: the remainder is not a sixth kind of thing, so it stays grey. */
const REMAINDER = m.kit_term_everything_else();
const ink = (one: Slice | undefined, at: number) =>
  one?.label === REMAINDER ? 'var(--subtle)' : (TONES[at] ?? INK);

/** The parts of a whole, with everything past the fifth as one remainder. */
function parts(result: ReportResult, field?: string): Slice[] {
  const all = sliced(result, field).filter((one) => one.value > 0);
  const head = all.slice(0, SLICES_MOST + 1);
  const rest = all.slice(SLICES_MOST + 1).reduce((sum, one) => sum + one.value, 0);
  return rest > 0 ? [...head, { label: REMAINDER, value: rest, shown: '' }] : head;
}

/**
 * One whole as a single bar, each part a length of it: the answer to "what was it made of" where a
 * donut asks the reader to compare angles.
 */
export function Meter({ result, field }: Drawn) {
  const style = useStyle();
  const all = parts(result, field);
  const whole = all.reduce((sum, one) => sum + one.value, 0);
  if (whole === 0) return <Nothing note={m.kit_empty_nothing_to_share()} />;
  /// Where each part ends along the whole, so a cell can be asked which part it lands in.
  const ends: number[] = [];
  for (const one of all) ends.push((ends.at(-1) ?? 0) + one.value);
  /// A cell and the part it lands in: a cell is its place in the row, so that is its key.
  const cells = Array.from({ length: METER_PIPS }, (_, at) => {
    const through = ((at + 0.5) / METER_PIPS) * whole;
    const found = ends.findIndex((end) => through <= end);
    return { key: `cell-${at}`, part: found === -1 ? all.length - 1 : found };
  });

  return (
    <div className="flex h-full flex-col justify-center gap-3">
      {style === 'segments' ? (
        <div className="flex w-full gap-[3px]">
          {cells.map((cell) => (
            <span
              key={cell.key}
              className="h-3 flex-1 rounded-[2px]"
              style={{ background: ink(all[cell.part], cell.part) }}
              title={all[cell.part]?.label}
            />
          ))}
        </div>
      ) : (
        <div className="flex h-3 w-full gap-0.5 overflow-hidden">
          {all.map((one, at) => (
            <span
              key={one.label}
              className="h-full min-w-0.5 rounded-sm first:rounded-l-md last:rounded-r-md"
              style={{ width: `${(one.value / whole) * 100}%`, ...cssPaint(style, ink(one, at)) }}
              title={`${one.label} · ${one.shown || one.value}`}
            />
          ))}
        </div>
      )}
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-label">
        {all.map((one, at) => (
          <li key={one.label} className="flex items-center gap-1.5">
            <span className="size-2 shrink-0 rounded-full" style={{ background: ink(one, at) }} />
            <span className="truncate text-muted-foreground" title={one.label}>
              {one.label}
            </span>
            <span className="tabular-nums">{Math.round((one.value / whole) * 100)}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The ranked list: a name, its figure, and a bar behind the row rather than beside it. A long name
 * stays readable, which is what a bar chart of twenty categories cannot manage.
 */
export function Rank({ result, field }: Drawn) {
  const style = useStyle();
  const rows = sliced(result, field).slice(0, BARS_MOST);
  const top = Math.max(...rows.map((one) => one.value), 0) || 1;
  if (rows.length === 0) return <Nothing note={m.kit_empty_nothing_to_rank()} />;

  return (
    <ul className="h-full space-y-0.5 overflow-auto text-label">
      {rows.map((one) => (
        <li key={one.label} className="relative flex items-center gap-2 rounded-sm px-1.5 py-1">
          <span
            className="absolute inset-y-0 left-0 rounded-sm"
            style={{
              width: one.value > 0 ? `${Math.max(2, (one.value / top) * 100)}%` : 0,
              ...rowPaint(style),
            }}
          />
          <span className="relative z-1 min-w-0 flex-1 truncate" title={one.label}>
            {one.label}
          </span>
          <span className="relative z-1 shrink-0 font-medium tabular-nums">{one.shown}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * How the measure is spread across the things grouped by, with the middle one marked: an average
 * hides that half the fleet sits at nothing and the rest at double. Few enough values are drawn as
 * themselves; past that they are counted into bins.
 */
export function Spread({ result, field }: Drawn) {
  const look = useLook();
  const style = useStyle();
  const id = useId();
  const values = sliced(result, field)
    .map((one) => one.value)
    .sort((a, b) => a - b);
  if (values.length === 0) return <Nothing note={m.kit_empty_nothing_to_spread()} />;
  const middle = values[Math.floor(values.length / 2)] ?? 0;
  if (values.length <= DOTS_MOST) return <DotStrip values={values} median={middle} />;
  const low = values[0] ?? 0;
  const high = values[values.length - 1] ?? 0;
  const step = (high - low) / (high === low ? 1 : BINS) || 1;
  const digits = step >= 10 ? 0 : Math.max(1, Math.ceil(-Math.log10(step)));
  const round = (n: number) => Number(n.toFixed(digits));
  const bins = Array.from({ length: high === low ? 1 : BINS }, (_, at) => ({
    label: `${round(low + at * step)}`,
    value: 0,
    shown: '',
  }));
  for (const one of values) {
    const at = Math.min(bins.length - 1, Math.floor((one - low) / step));
    const bin = bins[at];
    if (bin) {
      bin.value += 1;
      bin.shown = m.kit_tip_count_of({ count: bin.value, total: values.length });
    }
  }
  const most = Math.max(...bins.map((bin) => bin.value));
  const marked = bins[Math.min(bins.length - 1, Math.floor((middle - low) / step))]?.label;

  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={bins} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
        <defs>
          <Paint id={id} style={style} />
        </defs>
        {look.grid ? <CartesianGrid vertical={false} {...gridOf(style)} /> : null}
        <XAxis dataKey="label" interval={0} {...AXIS} />
        <YAxis width={valueWidth(most)} allowDecimals={false} {...AXIS} />
        <Tooltip content={<Hint />} cursor={{ fill: 'var(--muted)' }} />
        {/* The middle value, so a long tail does not read as the typical case. */}
        {marked ? (
          <ReferenceLine
            x={marked}
            stroke="var(--muted-foreground)"
            strokeDasharray="3 3"
            label={{
              value: m.kit_term_median(),
              position: 'top',
              fontSize: textSize('micro'),
              fill: 'var(--muted-foreground)',
            }}
          />
        ) : null}
        <Bar
          dataKey="value"
          {...barPaint(style, id)}
          radius={barRadius(style)}
          maxBarSize={40}
          isAnimationActive={false}
        />
      </BarChart>
    </ResponsiveContainer>
  );
}

/**
 * Every value as its own dot, packed off the line where two of them would overlap, with the middle
 * one marked. A dozen readings counted into eight bins is a shape made of noise; this is the
 * readings, and a column of dots is how many landed together.
 */
function DotStrip({ values, median }: { values: number[]; median: number }) {
  const low = values[0] ?? 0;
  const high = values[values.length - 1] ?? 0;
  const span = STRIP.w - 2 * STRIP.r;
  const across = (one: number) =>
    STRIP.r + (high === low ? span / 2 : ((one - low) / (high - low)) * span);
  /// The last x placed in each lane: a value takes the first lane whose dot it does not touch.
  const lanes: number[] = [];
  const dots = values.map((one) => {
    const x = across(one);
    const free = lanes.findIndex((last) => x - last >= STRIP.r * 2);
    const lane = free === -1 ? lanes.length : free;
    lanes[lane] = x;
    /// Lanes alternate above and below; the gap narrows so a full column fits inside the box.
    return { key: `dot-${lane}-${x}`, x, lane, one };
  });
  const levels = Math.max(1, Math.ceil((lanes.length - 1) / 2));
  const gap = Math.min(STRIP.r * 2 + 1, (STRIP.h / 2 - STRIP.r) / levels);
  const shown = (one: number) =>
    Math.abs(one) >= 10 ? Math.round(one) : Math.round(one * 10) / 10;

  return (
    <div className="flex h-full flex-col justify-center gap-1">
      <svg
        viewBox={`0 0 ${STRIP.w} ${STRIP.h}`}
        className="w-full"
        role="img"
        aria-label={m.kit_tip_values_median({ count: values.length, median: shown(median) })}
      >
        <line
          x1="0"
          x2={STRIP.w}
          y1={STRIP.h / 2}
          y2={STRIP.h / 2}
          stroke="var(--border)"
          strokeDasharray="2 4"
        />
        <text
          x={across(median)}
          y="9"
          textAnchor="middle"
          fontSize={textSize('micro')}
          fill="var(--muted-foreground)"
        >
          {m.kit_term_median()}
        </text>
        <line
          x1={across(median)}
          x2={across(median)}
          y1="13"
          y2={STRIP.h}
          stroke="var(--muted-foreground)"
          strokeDasharray="3 3"
        />
        {dots.map((dot) => (
          <circle
            key={dot.key}
            cx={dot.x}
            cy={STRIP.h / 2 + Math.ceil(dot.lane / 2) * gap * (dot.lane % 2 === 0 ? -1 : 1)}
            r={STRIP.r}
            fill="var(--ink, var(--chart-1))"
            stroke="var(--card)"
            strokeWidth="1.5"
          >
            <title>{shown(dot.one)}</title>
          </circle>
        ))}
      </svg>
      <p className="flex justify-between text-tick text-muted-foreground tabular-nums">
        <span>{shown(low)}</span>
        <span>{shown(high)}</span>
      </p>
    </div>
  );
}

/**
 * Then and now on one row: the two figures joined, so the move is the length of the join rather
 * than a difference the reader works out between two bars.
 */
export function Delta({ result, field, before, plain }: Drawn & { plain: ReactNode }) {
  const rows = sliced(result, field, before)
    .filter((one) => one.before !== undefined)
    .slice(0, BARS_MOST);
  if (rows.length === 0) return plain;
  const top = Math.max(...rows.flatMap((one) => [one.value, one.before ?? 0]), 0) || 1;
  const across = (n: number) => `${(n / top) * 100}%`;

  return (
    <div className="flex h-full flex-col gap-1.5">
      <ul className="min-h-0 flex-1 space-y-0.5 overflow-auto text-label">
        {rows.map((one) => {
          const was = one.before ?? 0;
          const [from, to] = was <= one.value ? [was, one.value] : [one.value, was];
          return (
            <li key={one.label} className="flex items-center gap-2 py-1">
              <span className="w-24 shrink-0 truncate text-muted-foreground" title={one.label}>
                {one.label}
              </span>
              <span className="relative h-3 min-w-0 flex-1">
                <span
                  className="absolute top-1/2 h-0.5 -translate-y-1/2 rounded-full bg-[var(--ink,var(--chart-1))]/40"
                  style={{ left: across(from), width: across(to - from) }}
                />
                <span
                  className="absolute top-1/2 size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-subtle ring-2 ring-card"
                  style={{ left: across(was) }}
                  title={m.kit_tip_before({ value: was })}
                />
                <span
                  className="absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--ink,var(--chart-1))] ring-2 ring-card"
                  style={{ left: across(one.value) }}
                  title={m.kit_tip_now({ value: one.shown })}
                />
              </span>
              <span className="w-14 shrink-0 text-right font-medium tabular-nums">{one.shown}</span>
            </li>
          );
        })}
      </ul>
      {/* Which dot is which: the pair is two periods, not two kinds of thing. */}
      <p className="flex items-center gap-3 text-label text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <span className="size-2 rounded-full bg-subtle" /> {m.kit_text_earlier()}
        </span>
        <span className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-full bg-[var(--ink,var(--chart-1))]" />{' '}
          {m.kit_text_this_period()}
        </span>
      </p>
    </div>
  );
}
