// The chart furniture the report views share: the axes and the tooltip in the app's own inks, and
// the one filled line the console draws, whether it fills a card or sits under a figure.

import { useId } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { EmptyState } from '@/components/ui/feedback';
import { textSize } from '@/lib/type-scale';
import { AXIS_TEXT, valueWidth } from './axis';
import { CURVE_TYPE, useLook } from './look';
import { bandTone } from './pivot';
import type { Slice } from './rows';
import { areaFill, beforeStroke, type ChartStyle, INK, lineStroke, Paint, useStyle } from './style';

/** A window with nothing in it, said the same way whichever form was asked for. */
export const Nothing = ({ note }: { note: string }) => <EmptyState title={note} />;

/// The rules behind a chart: dotted, so they sit under the marks instead of beside them.
export const GRID = { stroke: 'var(--border)', strokeDasharray: '2 4' } as const;

/** The rules behind a chart in each style: dots under a glow, plain hairlines under a drawing. */
export const gridOf = (style: ChartStyle) =>
  style === 'neon'
    ? ({ stroke: 'var(--border)', strokeDasharray: '1 7' } as const)
    : style === 'hatch'
      ? ({ stroke: 'var(--border)' } as const)
      : GRID;

export const AXIS = {
  stroke: 'var(--muted-foreground)',
  // Read on each render: at import the stylesheet may not be applied yet.
  get fontSize() {
    return textSize(AXIS_TEXT);
  },
  tickLine: false,
  axisLine: false,
} as const;

/** The band names, so identity is never colour alone. */
export function BandLegend({ bands }: { bands: string[] }) {
  return (
    <ul className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-label text-muted-foreground">
      {bands.map((band, at) => (
        <li key={band} className="flex items-center gap-1.5">
          <span
            className="size-2 shrink-0 rounded-full ring-1 ring-border"
            style={{ background: bandTone(band, at) }}
          />
          <span className="truncate" title={band}>
            {band}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function Hint({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: { payload: Slice }[];
  label?: string | number;
}) {
  const slice = payload?.[0]?.payload;
  if (!active || !slice) return null;
  return (
    <div className="rounded-md border border-border bg-card px-2 py-1.5 text-label shadow-pop">
      <p className="text-muted-foreground">{slice.label || label}</p>
      <p className="font-medium tabular-nums">{slice.shown}</p>
    </div>
  );
}

/**
 * The measure over its buckets, filled with a fade of its own line, and the earlier period behind
 * it when there is one. `bare` is the same line inside a number card: no axes, no grid, no hover,
 * because at that size they would be noise.
 */
export function Curve({
  rows,
  compared = false,
  bare = false,
}: {
  rows: Slice[];
  compared?: boolean;
  bare?: boolean;
}) {
  // One id per card, or two areas on one screen share a gradient and the second one wins.
  const id = useId();
  const look = useLook();
  const style = useStyle();
  const join = CURVE_TYPE[look.curve];
  const top = Math.max(0, ...rows.map((one) => Math.max(one.value, one.before ?? 0)));
  /// A single bucket has no line to draw, so its point is shown on its own. An outlined style draws
  /// every point hollow, the way a plotted reading is marked on paper.
  const dot =
    style === 'hatch'
      ? { r: 3, fill: 'var(--card)', stroke: INK, strokeWidth: 1.5 }
      : (rows.length === 1 || look.markers) && { r: 3.5, fill: INK, strokeWidth: 0 };
  const fill = look.area ? areaFill(style, id) : { fill: 'none' };
  return (
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart
        data={rows}
        margin={
          bare
            ? { top: 4, right: 0, bottom: 0, left: 0 }
            : { top: 6, right: 10, bottom: 0, left: 0 }
        }
      >
        <defs>
          <Paint id={id} style={style} />
        </defs>
        {/* Recharts reads its children one by one, so these stay apart rather than in a fragment. */}
        {bare || !look.grid ? null : <CartesianGrid vertical={false} {...gridOf(style)} />}
        {bare ? null : <XAxis dataKey="label" minTickGap={24} {...AXIS} />}
        {bare ? null : <YAxis width={valueWidth(top)} {...AXIS} />}
        {bare ? null : (
          <Tooltip
            content={<Hint />}
            cursor={{ stroke: 'var(--muted-foreground)', strokeDasharray: '3 3' }}
          />
        )}
        {compared ? (
          <Area
            type={join}
            dataKey="before"
            stroke={INK}
            strokeWidth={1.5}
            {...beforeStroke(style)}
            fill="none"
            dot={false}
            activeDot={false}
            isAnimationActive={false}
          />
        ) : null}
        <Area
          type={join}
          dataKey="value"
          {...lineStroke(style, id, bare)}
          {...fill}
          dot={bare ? false : dot}
          activeDot={bare ? false : { r: 4, strokeWidth: 2, stroke: 'var(--card)', fill: INK }}
          isAnimationActive={false}
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}
