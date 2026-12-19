// What the reader's chart style paints a mark with. One choice moves every chart at once; the
// palette still applies on top of it. The SVG forms read the fills from `Paint`, the HTML forms
// (calendar, uptime, rank, waffle) from the CSS helpers below.

import type { CSSProperties } from 'react';
import { textSize } from '@/lib/type-scale';
import { useLook } from './look';

/** The styles the console draws: solid ink, and Hatch for greyscale and print. */
export type ChartStyle = 'plain' | 'hatch';

/** The card's own hue, or the first series hue outside a card. */
export const INK = 'var(--ink, var(--chart-1))';

/** The style as drawn: a stored style other than Hatch reads as Plain. */
export function useStyle(): ChartStyle {
  const { style } = useLook();
  return style === 'hatch' ? 'hatch' : 'plain';
}

/// The distance between two hatch strokes.
const HATCH = 5;

/**
 * The fills one ink can be painted with, under `${id}-<name>`: the fade under a Plain line and the
 * Hatch pattern. The tiling is in the chart's own space, so a square stays square whatever shape
 * the mark turns out to be.
 */
export function Paint({ id, ink = INK }: { id: string; ink?: string }) {
  return (
    <>
      <linearGradient id={`${id}-area`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor={ink} stopOpacity={0.28} />
        <stop offset="100%" stopColor={ink} stopOpacity={0.02} />
      </linearGradient>
      <pattern
        id={`${id}-hatch`}
        width={HATCH}
        height={HATCH}
        patternUnits="userSpaceOnUse"
        patternTransform="rotate(45)"
      >
        <rect width={HATCH} height={HATCH} fill={ink} fillOpacity={0.1} />
        <line x1={0} y1={0} x2={0} y2={HATCH} stroke={ink} strokeWidth={1.5} />
      </pattern>
    </>
  );
}

/** A reference to one of the fills `Paint` defined under `id`. */
export const paintUrl = (id: string, name: 'area' | 'hatch') => `url(#${id}-${name})`;

type BarPaint = {
  fill: string;
  fillOpacity?: number;
  stroke?: string;
  strokeWidth?: number;
  strokeDasharray?: string;
};

/**
 * A bar's paint. `lit` is the one bar the eye should land on, the peak; Plain bars are all solid.
 */
export function barPaint(
  style: ChartStyle,
  id: string,
  { lit = false }: { lit?: boolean } = {},
): BarPaint {
  if (style === 'plain') return { fill: INK };
  return lit ? { fill: INK } : { fill: paintUrl(id, 'hatch'), stroke: INK, strokeWidth: 1 };
}

/** The earlier period behind a bar: faint ink, or a dashed outline where marks are outlined. */
export const beforePaint = (style: ChartStyle): BarPaint =>
  style === 'hatch'
    ? { fill: 'none', stroke: INK, strokeWidth: 1, strokeDasharray: '3 2' }
    : { fill: INK, fillOpacity: 0.22 };

type Corners = [number, number, number, number];

/** The rounded end is the data end only: a bar rounded at the baseline reads as floating. */
export function barRadius(style: ChartStyle, side = false): Corners {
  const end = style === 'plain' ? 4 : 0;
  return side ? [0, end, end, 0] : [end, end, 0, 0];
}

type Stroke = {
  stroke: string;
  strokeWidth: number;
  strokeDasharray?: string;
  strokeLinecap?: 'round';
};

/** A line's stroke. */
export function lineStroke(style: ChartStyle, bare = false): Stroke {
  if (style === 'hatch') return { stroke: INK, strokeWidth: bare ? 1.5 : 1.75 };
  return { stroke: INK, strokeWidth: bare ? 1.5 : 2 };
}

/** What fills under a line: the fade in Plain, the hatch pattern in Hatch. */
export function areaFill(style: ChartStyle, id: string) {
  if (style === 'hatch') return { fill: paintUrl(id, 'hatch'), fillOpacity: 1 };
  return { fill: paintUrl(id, 'area'), fillOpacity: 1 };
}

/** The earlier period behind a line. */
export const beforeStroke = (style: ChartStyle) =>
  style === 'hatch' ? { strokeOpacity: 0.6, strokeDasharray: '4 3' } : { strokeOpacity: 0.35 };

/// A figure's width per character as a share of its size, and the height of the tag behind it: SVG
/// text cannot be measured before it is drawn, and tabular figures are this wide.
const FIGURE_WIDTH = 0.62;
const TAG_HEIGHT = 18;

/**
 * The figure over the peak bar, for the styles that light it: a filled tag where the marks are
 * filled, the bare figure in bold where they are outlined. Recharts hands each label its bar.
 */
export function peakLabel(style: ChartStyle, peak: number, side = false) {
  return (props: {
    x?: number | string;
    y?: number | string;
    width?: number | string;
    height?: number | string;
    index?: number;
    value?: unknown;
  }) => {
    if (props.index !== peak || props.value == null) return null;
    const text = String(props.value);
    const size = textSize('micro');
    const [x, y, w, h] = [props.x, props.y, props.width, props.height].map(Number) as [
      number,
      number,
      number,
      number,
    ];
    const cx = side ? x + w + 6 + (text.length * size * FIGURE_WIDTH) / 2 + 4 : x + w / 2;
    const cy = side ? y + h / 2 : y - 11;
    const tagged = style !== 'hatch';
    const tag = text.length * size * FIGURE_WIDTH + 10;
    return (
      <g>
        {tagged ? (
          <rect
            x={cx - tag / 2}
            y={cy - TAG_HEIGHT / 2}
            width={tag}
            height={TAG_HEIGHT}
            rx={5}
            fill={INK}
          />
        ) : null}
        <text
          x={cx}
          y={cy + size * 0.35}
          textAnchor="middle"
          fontSize={size}
          fontWeight={600}
          fill={tagged ? 'var(--card)' : 'var(--foreground)'}
        >
          {text}
        </text>
      </g>
    );
  };
}

/** Where the largest value sits, so its bar can be lit; none when there is nothing to tell apart. */
export const peakOf = (values: number[]) => {
  if (values.length < 2) return -1;
  const most = Math.max(...values);
  const at = values.indexOf(most);
  return at >= 0 && values.indexOf(most, at + 1) === -1 ? at : -1;
};

/** Diagonal strokes for an HTML mark, `period` pixels apart, over `ground`. */
export const hatchCss = (ink: string, ground = 'transparent', period = 4) =>
  `repeating-linear-gradient(45deg, ${ink} 0 1.5px, ${ground} 1.5px ${period}px)`;

/** An ink at a share of its strength, for HTML marks that cannot hold an SVG fill. */
export const mix = (ink: string, percent: number) =>
  `color-mix(in oklch, ${ink} ${Math.round(percent)}%, transparent)`;

/**
 * The same paints for an HTML mark: a length behind a row, a meter, a cell. `strength` is how much
 * of the ink the mark carries, from 0 to 1.
 */
export function cssPaint(style: ChartStyle, ink: string, strength = 1): CSSProperties {
  const on = mix(ink, 100 * strength);
  if (style === 'plain') return { background: on };
  return {
    background: hatchCss(on, mix(ink, 10), 5),
    boxShadow: `inset 0 0 0 1px ${on}`,
  };
}

/// How much ink the bar behind a ranked row carries: enough to compare, faint enough to read over.
const ROW_STRENGTH = { plain: 0.18, hatch: 0.55 };

/** The length behind a ranked row, under its name and figure. */
export const rowPaint = (style: ChartStyle) => cssPaint(style, INK, ROW_STRENGTH[style]);
