// The one bar series every bar chart draws, painted in the reader's style with its peak lit.

import { Bar, Cell, LabelList } from 'recharts';
import type { Slice } from './rows';
import { barPaint, barRadius, type ChartStyle, peakLabel, peakOf } from './style';

/// The room a lit peak's figure needs above an upright bar or past the end of one lying down.
export const PEAK_ROOM = { top: 22, side: 44 };

/**
 * Called, not mounted: Recharts reads its children's types, so a bar wrapped in a component of our
 * own would not be drawn. The lit peak alone carries its figure.
 */
export function paintedBars({
  style,
  id,
  rows,
  most,
  side = false,
}: {
  style: ChartStyle;
  id: string;
  rows: Slice[];
  most: number;
  side?: boolean;
}) {
  const peak = style === 'plain' ? -1 : peakOf(rows.map((one) => one.value));
  return (
    <Bar
      dataKey="value"
      {...barPaint(style, id)}
      radius={barRadius(style, side)}
      maxBarSize={most}
      isAnimationActive={false}
    >
      {rows.map((one, at) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: two rows may share a label, and cells go by place
        <Cell key={`${at}-${one.label}`} {...barPaint(style, id, { lit: at === peak })} />
      ))}
      {peak >= 0 ? <LabelList dataKey="shown" content={peakLabel(style, peak, side)} /> : null}
    </Bar>
  );
}

/** Whether a chart of these rows lights a peak, and so needs the room for its figure. */
export const litPeak = (style: ChartStyle, rows: Slice[]) =>
  style !== 'plain' && peakOf(rows.map((one) => one.value)) >= 0;
