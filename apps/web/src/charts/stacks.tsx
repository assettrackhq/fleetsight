// The two forms that read an answer grouped twice: a bar split into its bands, and the same matrix
// as a field of cells. Both fall back to the one-dimensional form when there is no second grouping.

import { type ReactNode, useId } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, XAxis, YAxis } from 'recharts';
import type { ReportResult } from '@/api';
import { useBottomAxis, valueWidth } from './axis';
import { AXIS, BandLegend, gridOf } from './parts';
import { bandTone, pivoted } from './pivot';
import { type ChartStyle, Paint, paintUrl, useStyle } from './style';

/** The chart's margins either side of the plot, which a bottom axis's slots do not get. */
const AXIS_GUTTER = 8;

type Twice = { result: ReportResult; field?: string; share?: boolean; plain: ReactNode };

/**
 * One band of a stacked bar. The surface-coloured edge is the gap between two bands, so neighbours
 * never read as one; an outlined style draws that edge in the band's own hue instead.
 */
function stackPaint(style: ChartStyle, id: string, tone: string) {
  const gap = { stroke: 'var(--card)', strokeWidth: 1 };
  return style === 'plain'
    ? { fill: tone, ...gap }
    : { fill: paintUrl(id, 'hatch'), stroke: tone, strokeWidth: 1 };
}

/**
 * One bar per bucket, split by the second grouping. `share` turns every bar into the same height,
 * which answers "what was it made of" where the plain stack answers "how much was there".
 */
export function Stack({ result, field, share = false, plain }: Twice) {
  const style = useStyle();
  const id = useId();
  const matrix = pivoted(result, field);
  const side = share ? valueWidth(100, '%') : valueWidth(Math.max(0, ...(matrix?.totals ?? [])));
  const bottom = useBottomAxis(matrix?.labels.length ?? 0, side + AXIS_GUTTER);
  if (!matrix) return plain;
  const rows = matrix.labels.map((label, at) => {
    const cells = matrix.cells[at] ?? [];
    const whole = matrix.totals[at] || 1;
    const row: Record<string, number | string> = { label };
    for (const [band, value] of matrix.bands.map((b, i) => [b, cells[i] ?? 0] as const)) {
      row[band] = share ? (value / whole) * 100 : value;
    }
    return row;
  });

  return (
    <div className="flex h-full min-h-0 flex-col gap-1.5">
      <div className="min-h-0 flex-1">
        <ResponsiveContainer width="100%" height="100%" onResize={bottom.onResize}>
          <BarChart data={rows} margin={{ top: 4, right: 8, bottom: 0, left: 0 }}>
            <defs>
              {matrix.bands.map((band, at) => (
                <Paint key={band} id={`${id}-${at}`} ink={bandTone(band, at)} />
              ))}
            </defs>
            <CartesianGrid vertical={false} {...gridOf(style)} />
            <XAxis
              dataKey="label"
              interval={bottom.interval}
              minTickGap={8}
              tick={bottom.tick}
              {...AXIS}
            />
            <YAxis
              width={side}
              {...AXIS}
              domain={share ? [0, 100] : undefined}
              tickFormatter={share ? (v: number) => `${v}%` : undefined}
            />
            {matrix.bands.map((band, at) => (
              <Bar
                key={band}
                dataKey={band}
                stackId="all"
                {...stackPaint(style, `${id}-${at}`, bandTone(band, at))}
                maxBarSize={28}
                isAnimationActive={false}
              />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
      <BandLegend bands={matrix.bands} />
    </div>
  );
}

/**
 * The matrix as cells, one hue deepening with the measure: a month of a fleet fits where thirty
 * lines would not. Magnitude is one hue light to dark, never a second colour.
 */
export function Field({ result, field, plain }: Twice) {
  const matrix = pivoted(result, field);
  if (!matrix) return plain;
  const top = Math.max(0, ...matrix.cells.flat()) || 1;
  const column = result.columns.find((one) => one.key === matrix.measure);

  return (
    <div className="flex h-full min-h-0 flex-col gap-2 overflow-auto">
      <table className="w-full border-separate border-spacing-0.5 text-caption">
        <thead>
          <tr>
            <th className="sticky left-0 bg-card" />
            {matrix.bands.map((band) => (
              <th
                key={band}
                className="truncate px-0.5 pb-0.5 font-normal text-muted-foreground"
                title={band}
              >
                {band.length > 8 ? `${band.slice(0, 7)}…` : band}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {matrix.labels.map((label, down) => (
            <tr key={label}>
              <th
                className="sticky left-0 max-w-24 truncate bg-card pr-1.5 text-right font-normal text-muted-foreground"
                title={label}
              >
                {label}
              </th>
              {matrix.bands.map((band, across) => {
                const value = matrix.cells[down]?.[across] ?? 0;
                return (
                  <td key={band} className="p-0">
                    <span
                      className="block h-5 w-full min-w-3 rounded-sm ring-1 ring-border/60"
                      style={{
                        background: 'var(--ink, var(--chart-1))',
                        opacity: 0.06 + (value / top) * 0.94,
                      }}
                      title={`${label} · ${band} · ${value}`}
                    />
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {/* The ramp is the legend: a cell says how much, and the ends say how much that is. */}
      <p className="flex items-center gap-1.5 text-caption text-muted-foreground">
        <span>0</span>
        <span
          className="h-2 w-16 rounded-sm"
          style={{
            background:
              'linear-gradient(to right, color-mix(in oklch, var(--ink, var(--chart-1)) 6%, transparent), var(--ink, var(--chart-1)))',
          }}
        />
        <span className="tabular-nums">{top}</span>
        <span className="truncate">{column?.label ?? matrix.measure}</span>
      </p>
    </div>
  );
}
