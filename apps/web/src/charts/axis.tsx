// Axis sizing for chart labels. Recharts wraps a tick that does not fit, and two wrapped names
// overprint each other, so a name is cut with an ellipsis to the room its axis has instead.

import { useCallback, useState } from 'react';
import { type TextSize, textSize } from '@/lib/type-scale';
import { measure } from './measure';

export const AXIS_TEXT: TextSize = 'tick';

/** The breathing room between a tick and the plot or the edge. */
const PAD = 8;
/** The category axis never claims more than this share of the chart's width. */
const SHARE = 0.4;
/** Until the chart reports its width, a category axis stays this wide at most. */
const UNMEASURED = 120;
const FLOOR = 40;

const textWidth = (text: string, size: TextSize = AXIS_TEXT) => measure(text, size);

/** The text cut to `room` pixels, with an ellipsis where it was cut; at least one character stays. */
function clip(text: string, room: number, size: TextSize = AXIS_TEXT): string {
  if (textWidth(text, size) <= room) return text;
  const cut = (keep: number) => `${text.slice(0, keep).trimEnd()}…`;
  let lo = 1;
  let hi = text.length - 1;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (textWidth(cut(mid), size) <= room) lo = mid;
    else hi = mid - 1;
  }
  return cut(lo);
}

/** The width of a numeric axis from its largest figure. */
export const valueWidth = (top: number, suffix = '') =>
  Math.max(28, textWidth(`${Math.round(top).toLocaleString()}${suffix}`) + PAD);

type TickProps = {
  x?: number | string;
  y?: number | string;
  payload?: { value?: string | number };
};

/**
 * One tick as a single line: `anchor` end for a category axis down the side, middle for one along
 * the bottom. The whole name stays in the tooltip of the tick.
 */
export function ClippedTick({
  x,
  y,
  payload,
  room,
  anchor,
}: TickProps & { room: number; anchor: 'end' | 'middle' }) {
  const name = String(payload?.value ?? '');
  return (
    <text
      x={Number(x)}
      y={Number(y)}
      dy={anchor === 'end' ? 4 : 12}
      textAnchor={anchor}
      fontSize={textSize(AXIS_TEXT)}
      fill="var(--muted-foreground)"
    >
      <title>{name}</title>
      {clip(name, room)}
    </text>
  );
}

/**
 * The category axis down the side of a horizontal bar chart: as wide as its longest name needs, no
 * wider than a share of the chart. `onResize` goes on the chart's container to report that width.
 */
export function useSideAxis(names: string[]) {
  const [chart, setChart] = useState(0);
  const onResize = useCallback((width: number) => setChart(Math.round(width)), []);
  const longest = Math.max(0, ...names.map((name) => textWidth(name)));
  const cap = chart > 0 ? chart * SHARE : UNMEASURED;
  const width = Math.round(Math.min(cap, Math.max(FLOOR, longest + PAD)));
  const tick = (props: TickProps) => <ClippedTick {...props} room={width - PAD} anchor="end" />;
  return { width, onResize, tick };
}

/**
 * The category axis along the bottom: each name gets its slot's width. Where a slot is too narrow
 * to read anything, `interval` lets Recharts skip names instead.
 */
export function useBottomAxis(count: number, spent: number) {
  const [chart, setChart] = useState(0);
  const onResize = useCallback((width: number) => setChart(Math.round(width)), []);
  const slot = chart > 0 && count > 0 ? Math.floor((chart - spent) / count) : 0;
  const tick = (props: TickProps) => (
    <ClippedTick {...props} room={Math.max(slot - 4, textWidth('…'))} anchor="middle" />
  );
  return { onResize, tick, interval: slot >= FLOOR ? (0 as const) : ('preserveStartEnd' as const) };
}

/** Steps a reader counts in without effort, within each power of ten. */
const ROUND_STEPS = [1, 2, 5, 10];
const VALUE_TICKS = 4;

/**
 * Value-axis ticks from zero in a round step: left to itself Recharts picks steps like 85.
 * Returns nothing when the values are not all positive, and the axis keeps its own ticks.
 */
export function roundTicks(most: number): number[] | undefined {
  if (!(most > 0)) return undefined;
  const raw = most / VALUE_TICKS;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = (ROUND_STEPS.find((one) => one * power >= raw) ?? 10) * power;
  // Rounded, because 3 × 0.1 is 0.30000000000000004 in floating point.
  return Array.from({ length: Math.ceil(most / step) + 1 }, (_, at) =>
    Number((at * step).toPrecision(12)),
  );
}
