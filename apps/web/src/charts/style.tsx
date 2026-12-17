// What the reader's chart style paints a mark with. One choice moves every chart at once; the
// palette, the join and the switches still apply on top of it. The SVG forms read the fills from
// `Paint`, the HTML forms (calendar, uptime, rank, waffle) from the CSS helpers below.

import type { ChartStyle } from '@fleetsight/contract';
import type { CSSProperties } from 'react';
import { useThemeMode } from '@/app/appearance';
import { textSize } from '@/lib/type-scale';
import { useLook } from './look';

export type { ChartStyle };

/** The card's own hue, or the first series hue outside a card. */
export const INK = 'var(--ink, var(--chart-1))';

/** The style as drawn: a glow on a light surface is only a blur, so `neon` reads as `gradient`. */
export function useStyle(): ChartStyle {
  const { style } = useLook();
  const mode = useThemeMode();
  return style === 'neon' && mode === 'light' ? 'gradient' : style;
}

/// The square a pip fill is tiled from and the gap between two, in the chart's own space.
const PIP = 5;
const PIP_GAP = 1.5;
/// The distance between two hatch strokes.
const HATCH = 5;

/**
 * Every fill one ink can be painted with, under `${id}-<name>`. The tilings are in the chart's own
 * space, so a square stays square whatever shape the mark turns out to be. The stroke gradient and
 * the glow are measured against the whole chart: a flat line has no height of its own, and a
 * gradient or filter sized to it would draw nothing.
 */
export function Paint({ id, style, ink = INK }: { id: string; style: ChartStyle; ink?: string }) {
  const light = useThemeMode() === 'light';
  const under = style === 'plain' ? [0.28, 0.02] : [0.42, 0];
  return (
    <>
      <linearGradient id={`${id}-fade`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor={ink} stopOpacity={0.95} />
        <stop offset="100%" stopColor={ink} stopOpacity={style === 'neon' ? 0.06 : 0.18} />
      </linearGradient>
      <linearGradient id={`${id}-side`} x1="0" y1="0" x2="1" y2="0">
        <stop offset="0%" stopColor={ink} stopOpacity={style === 'neon' ? 0.06 : 0.18} />
        <stop offset="100%" stopColor={ink} stopOpacity={0.95} />
      </linearGradient>
      <linearGradient id={`${id}-area`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor={ink} stopOpacity={under[0]} />
        <stop offset="100%" stopColor={ink} stopOpacity={under[1]} />
      </linearGradient>
      <linearGradient
        id={`${id}-stroke`}
        gradientUnits="userSpaceOnUse"
        x1="0%"
        y1="0"
        x2="100%"
        y2="0"
      >
        <stop offset="0%" stopColor={ink} />
        <stop offset="100%" stopColor="var(--chart-3)" />
      </linearGradient>
      <pattern id={`${id}-pips`} width={PIP} height={PIP} patternUnits="userSpaceOnUse">
        <rect width={PIP - PIP_GAP} height={PIP - PIP_GAP} rx={0.5} fill={ink} />
      </pattern>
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
      <filter
        id={`${id}-glow`}
        filterUnits="userSpaceOnUse"
        x="-5%"
        y="-5%"
        width="110%"
        height="110%"
      >
        {/* A glow on a light surface is only a blur, so there the filter passes the mark through. */}
        <feGaussianBlur stdDeviation={light ? 0 : style === 'neon' ? 4 : 2.5} result="blur" />
        <feMerge>
          {light ? null : <feMergeNode in="blur" />}
          <feMergeNode in="SourceGraphic" />
        </feMerge>
      </filter>
    </>
  );
}

/** A reference to one of the fills `Paint` defined under `id`. */
export const paintUrl = (
  id: string,
  name: 'fade' | 'side' | 'area' | 'stroke' | 'pips' | 'hatch' | 'glow',
) => `url(#${id}-${name})`;

type BarPaint = {
  fill: string;
  fillOpacity?: number;
  stroke?: string;
  strokeWidth?: number;
  strokeDasharray?: string;
  filter?: string;
};

/**
 * A bar's paint. `lit` is the one bar the eye should land on, the peak; `side` is a bar lying down,
 * whose gradient runs along it rather than up.
 */
export function barPaint(
  style: ChartStyle,
  id: string,
  { lit = false, side = false }: { lit?: boolean; side?: boolean } = {},
): BarPaint {
  const fade = paintUrl(id, side ? 'side' : 'fade');
  switch (style) {
    case 'plain':
      return { fill: INK };
    case 'gradient':
      return { fill: lit ? INK : fade };
    case 'segments':
      return { fill: paintUrl(id, 'pips'), fillOpacity: lit ? 1 : 0.5 };
    case 'hatch':
      return lit ? { fill: INK } : { fill: paintUrl(id, 'hatch'), stroke: INK, strokeWidth: 1 };
    case 'neon':
      return { fill: fade, filter: lit ? paintUrl(id, 'glow') : undefined };
  }
}

/** The earlier period behind a bar: faint ink, or a dashed outline where marks are outlined. */
export const beforePaint = (style: ChartStyle): BarPaint =>
  style === 'hatch'
    ? { fill: 'none', stroke: INK, strokeWidth: 1, strokeDasharray: '3 2' }
    : { fill: INK, fillOpacity: 0.22 };

type Corners = [number, number, number, number];

/** The rounded end is the data end only: a bar rounded at the baseline reads as floating. */
export function barRadius(style: ChartStyle, side = false): Corners {
  const end = { plain: 4, gradient: 6, segments: 1, hatch: 0, neon: 8 }[style];
  return side ? [0, end, end, 0] : [end, end, 0, 0];
}

type Stroke = {
  stroke: string;
  strokeWidth: number;
  strokeDasharray?: string;
  strokeLinecap?: 'round';
  filter?: string;
};

/** A line's stroke. `segments` draws it as a row of dots, which a round cap on a zero dash makes. */
export function lineStroke(style: ChartStyle, id: string, bare = false): Stroke {
  switch (style) {
    case 'plain':
      return { stroke: INK, strokeWidth: bare ? 1.5 : 2 };
    case 'gradient':
      return { stroke: INK, strokeWidth: bare ? 2 : 2.5, filter: paintUrl(id, 'glow') };
    case 'segments':
      return { stroke: INK, strokeWidth: 3.5, strokeDasharray: '0 6', strokeLinecap: 'round' };
    case 'hatch':
      return { stroke: INK, strokeWidth: bare ? 1.5 : 1.75 };
    case 'neon':
      return { stroke: paintUrl(id, 'stroke'), strokeWidth: 2.5, filter: paintUrl(id, 'glow') };
  }
}

/** What fills under a line when the fade is switched on. */
export function areaFill(style: ChartStyle, id: string) {
  if (style === 'segments') return { fill: paintUrl(id, 'pips'), fillOpacity: 0.3 };
  if (style === 'hatch') return { fill: paintUrl(id, 'hatch'), fillOpacity: 1 };
  return { fill: paintUrl(id, 'area'), fillOpacity: 1 };
}

/** The earlier period behind a line. */
export const beforeStroke = (style: ChartStyle) =>
  style === 'hatch' || style === 'segments'
    ? { strokeOpacity: 0.6, strokeDasharray: '4 3' }
    : { strokeOpacity: 0.35 };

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
    const tagged = style !== 'hatch' && style !== 'segments';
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
  switch (style) {
    case 'plain':
      return { background: on };
    case 'gradient':
      return { background: `linear-gradient(to right, ${mix(ink, 15 * strength)}, ${on})` };
    case 'segments':
      return {
        background: `repeating-linear-gradient(to right, ${on} 0 4px, transparent 4px 6px)`,
      };
    case 'hatch':
      return {
        background: hatchCss(on, mix(ink, 10), 5),
        boxShadow: `inset 0 0 0 1px ${on}`,
      };
    case 'neon':
      return {
        background: `linear-gradient(to right, ${mix(ink, 10 * strength)}, ${on})`,
        boxShadow: `0 0 8px ${mix(ink, 55 * strength)}`,
      };
  }
}

/// How much ink the bar behind a ranked row carries: enough to compare, faint enough to read over.
const ROW_STRENGTH = { plain: 0.18, gradient: 0.35, segments: 0.3, hatch: 0.55, neon: 0.35 };

/** The length behind a ranked row, under its name and figure. */
export const rowPaint = (style: ChartStyle) => cssPaint(style, INK, ROW_STRENGTH[style]);
