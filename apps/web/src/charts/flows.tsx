// The forms that read an answer along time: upright bars, bands stacked into an area, and a figure
// with its own trend under it. Each falls back to a plainer form when its answer cannot carry it.

import { type ReactNode, useId } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { ReportResult } from '@/api';
import { textSize } from '@/lib/type-scale';
import { m } from '@/paraglide/messages.js';
import { roundTicks, useBottomAxis, valueWidth } from './axis';
import { litPeak, PEAK_ROOM, paintedBars } from './bars';
import { CURVE_TYPE, useLook } from './look';
import { AXIS, BandLegend, Curve, gridOf, Hint, Nothing } from './parts';
import { bandTone, pivoted } from './pivot';
import { BARS_MOST, sliced } from './rows';
import {
  areaFill,
  barRadius,
  beforePaint,
  type ChartStyle,
  Paint,
  paintUrl,
  useStyle,
} from './style';

/** The chart's margins either side of the plot, which a bottom axis's slots do not get. */
const AXIS_GUTTER = 12;
/** Upright bars past this many are days, not categories, and the axis skips names instead. */
const COLUMNS_MOST = 62;

type Drawn = { result: ReportResult; field?: string; before?: ReportResult };

/**
 * Upright bars, for time and for a handful of short names: a day reads left to right, which a bar
 * lying down does not. The earlier period stands faintly beside each bar.
 */
export function Columns({ result, field, before }: Drawn) {
  const look = useLook();
  const style = useStyle();
  const id = useId();
  const rows = sliced(result, field, before).slice(0, COLUMNS_MOST);
  const ticks = roundTicks(Math.max(0, ...rows.flatMap((one) => [one.value, one.before ?? 0])));
  const side = valueWidth(ticks?.at(-1) ?? 0);
  const bottom = useBottomAxis(rows.length, side + AXIS_GUTTER);
  if (rows.length === 0) return <Nothing note={m.dashboards_empty_no_bars()} />;
  const labels = look.labels && rows.length <= BARS_MOST;
  const top = litPeak(style, rows, labels) ? PEAK_ROOM.top : 6;
  return (
    <ResponsiveContainer width="100%" height="100%" onResize={bottom.onResize}>
      <BarChart data={rows} margin={{ top, right: 8, bottom: 0, left: 0 }}>
        <defs>
          <Paint id={id} style={style} />
        </defs>
        {look.grid ? <CartesianGrid vertical={false} {...gridOf(style)} /> : null}
        <XAxis
          dataKey="label"
          interval={bottom.interval}
          minTickGap={8}
          tick={bottom.tick}
          {...AXIS}
        />
        <YAxis
          width={side}
          ticks={ticks}
          domain={ticks ? [0, ticks.at(-1) ?? 0] : undefined}
          {...AXIS}
        />
        <Tooltip content={<Hint />} cursor={{ fill: 'var(--muted)' }} />
        {before ? (
          <Bar
            dataKey="before"
            {...beforePaint(style)}
            radius={barRadius(style)}
            maxBarSize={28}
            isAnimationActive={false}
          />
        ) : null}
        {paintedBars({ style, id, rows, labels, most: 28 })}
      </BarChart>
    </ResponsiveContainer>
  );
}

/**
 * The second grouping stacked into bands along time: what the whole was made of, day by day. Given
 * one grouping it is the plain filled line.
 */
export function Bands({ result, field, plain }: Drawn & { plain: ReactNode }) {
  const look = useLook();
  const style = useStyle();
  const id = useId();
  const matrix = pivoted(result, field);
  if (!matrix) return plain;
  const rows = matrix.labels.map((label, at) => {
    const row: Record<string, number | string> = { label };
    matrix.bands.forEach((band, i) => {
      row[band] = matrix.cells[at]?.[i] ?? 0;
    });
    return row;
  });
  const top = Math.max(0, ...matrix.totals);
  return (
    <div className="flex h-full min-h-0 flex-col gap-1.5">
      <div className="min-h-0 flex-1">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={rows} margin={{ top: 6, right: 10, bottom: 0, left: 0 }}>
            <defs>
              {matrix.bands.map((band, at) => (
                <Paint key={band} id={`${id}-${at}`} style={style} ink={bandTone(band, at)} />
              ))}
            </defs>
            {look.grid ? <CartesianGrid vertical={false} {...gridOf(style)} /> : null}
            <XAxis dataKey="label" minTickGap={24} {...AXIS} />
            <YAxis width={valueWidth(top)} {...AXIS} />
            <Tooltip
              cursor={{ stroke: 'var(--muted-foreground)', strokeDasharray: '3 3' }}
              contentStyle={{
                background: 'var(--card)',
                border: '1px solid var(--border)',
                borderRadius: 6,
                fontSize: textSize('label'),
              }}
            />
            {matrix.bands.map((band, at) => (
              <Area
                key={band}
                type={CURVE_TYPE[look.curve]}
                dataKey={band}
                stackId="all"
                {...bandPaint(style, `${id}-${at}`, bandTone(band, at), look.area)}
                dot={false}
                isAnimationActive={false}
              />
            ))}
          </AreaChart>
        </ResponsiveContainer>
      </div>
      <BandLegend bands={matrix.bands} />
    </div>
  );
}

/** One band of a stacked area: its own hue as the stroke, and the style's fill under it. */
function bandPaint(style: ChartStyle, id: string, tone: string, area: boolean) {
  const under =
    style === 'plain'
      ? { fill: tone, fillOpacity: area ? 0.35 : 0.12 }
      : style === 'segments' || style === 'hatch'
        ? areaFill(style, id)
        : { fill: paintUrl(id, 'fade'), fillOpacity: area ? 0.7 : 0.3 };
  const glow = style === 'neon' || style === 'gradient' ? { filter: paintUrl(id, 'glow') } : {};
  return { stroke: tone, strokeWidth: style === 'plain' ? 1.5 : 2, ...under, ...glow };
}

/**
 * A figure over the line that made it: the whole window in large type, the days under it bare, and
 * the change from the first day to the last beside the figure. `figure` is the number already
 * written the console's way; the line reads the same answer as numbers.
 */
export function Spark({ result, field, figure }: Drawn & { figure: ReactNode }) {
  const rows = sliced(result, field);
  const first = rows[0]?.value;
  const last = rows.at(-1)?.value;
  const change =
    rows.length > 1 && first !== undefined && last !== undefined && first !== 0
      ? Math.round(((last - first) / Math.abs(first)) * 100)
      : undefined;
  return (
    <div className="flex h-full min-h-0 flex-col gap-1">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">{figure}</div>
        {change === undefined ? null : (
          <span
            className="shrink-0 rounded-sm bg-muted px-1.5 py-0.5 text-label tabular-nums text-muted-foreground"
            title={m.dashboards_tip_first_to_last_day()}
          >
            {change > 0 ? '+' : ''}
            {change}%
          </span>
        )}
      </div>
      {rows.length > 1 ? (
        <div className="min-h-0 flex-1">
          <Curve rows={rows} bare />
        </div>
      ) : null}
    </div>
  );
}
