// The one bar series every bar chart draws, painted in the reader's style with its peak lit.

import { Bar, Cell, LabelList } from 'recharts';
import { textSize } from '@/lib/type-scale';
import type { Slice } from './rows';
import { barPaint, barRadius, type ChartStyle, peakLabel, peakOf } from './style';

/// The room a lit peak's figure needs above an upright bar or past the end of one lying down.
export const PEAK_ROOM = { top: 22, side: 44 };

/**
 * Called, not mounted: Recharts reads its children's types, so a bar wrapped in a component of our
 * own would not be drawn. `labels` writes every figure; without it the peak alone carries one.
 */
export function paintedBars({
  style,
  id,
  rows,
  labels,
  most,
  side = false,
}: {
  style: ChartStyle;
  id: string;
  rows: Slice[];
  labels: boolean;
  most: number;
  side?: boolean;
}) {
  const peak = style === 'plain' ? -1 : peakOf(rows.map((one) => one.value));
  return (
    <Bar
      dataKey="value"
      {...barPaint(style, id, { side })}
      radius={barRadius(style, side)}
      maxBarSize={most}
      isAnimationActive={false}
    >
      {rows.map((one, at) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: two rows may share a label, and cells go by place
        <Cell key={`${at}-${one.label}`} {...barPaint(style, id, { lit: at === peak, side })} />
      ))}
      {labels ? (
        <LabelList
          dataKey="shown"
          position={side ? 'right' : 'top'}
          fontSize={textSize(side ? 'tick' : 'micro')}
          fill="var(--muted-foreground)"
        />
      ) : peak >= 0 ? (
        <LabelList dataKey="shown" content={peakLabel(style, peak, side)} />
      ) : null}
    </Bar>
  );
}

/** Whether a chart of these rows lights a peak, and so needs the room for its figure. */
export const litPeak = (style: ChartStyle, rows: Slice[], labels: boolean) =>
  !labels && style !== 'plain' && peakOf(rows.map((one) => one.value)) >= 0;
