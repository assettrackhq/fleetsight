// The icons drawn here rather than taken from lucide: the helper that draws them, and the signs in
// their own colours. Screens reach them through icons.tsx, as every other icon.

import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';
import type { IconProps } from './icons';

/** Same call signature as a lucide icon, so the two mix inside `Tile`, `Button` and `Page`. */
export const icon = (body: ReactNode) =>
  // biome-ignore lint/correctness/noComponentHookFactories: making components is this helper's job
  function Icon({ className }: IconProps) {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        className={cn('size-4 shrink-0', className)}
      >
        {body}
      </svg>
    );
  };

/*
 * What a unit is doing, in its own colours whatever the text around it: the faces of the signs the
 * fleet map stands beside each vehicle. The map's copies are CSS art in domain/vehicle-cue.css, the
 * same drawing on a post; a change to one is a change to both.
 */

/** A stop within a trip: the red octagon with STOP across it. */
export const StopSign = icon(
  <g transform="scale(1.5)" strokeLinecap="butt" strokeLinejoin="miter">
    <path
      d="M4.9.6h6.2l4.3 4.3v6.2l-4.3 4.3H4.9L.6 11.1V4.9z"
      fill="#fff"
      stroke="#000"
      strokeOpacity=".3"
      strokeWidth=".8"
    />
    <path d="M5.5 2h5L14 5.5v5L10.5 14h-5L2 10.5v-5z" fill="#e5483d" stroke="none" />
    <path
      d="M4.8 6.7H2.9V8h1.9v1.3H2.7M5.6 6.7h2.1M6.65 6.7v2.6M8.6 6.7h1.9v2.6H8.6zM11.5 9.3V6.7H13V8h-1.5"
      stroke="#fff"
      strokeWidth=".75"
    />
  </g>,
);

/** A coloured square inside a sign's white rim, its glyph drawn in white on a 16-unit grid. */
const tile = (fill: string, glyph: ReactNode) =>
  icon(
    <g transform="scale(1.5)" stroke="#fff" fill="none">
      <rect
        x=".6"
        y=".6"
        width="14.8"
        height="14.8"
        rx="3"
        fill="#fff"
        stroke="#000"
        strokeOpacity=".3"
        strokeWidth=".8"
      />
      <rect x="2" y="2" width="12" height="12" rx="2" fill={fill} stroke="none" />
      {glyph}
    </g>,
  );

/** Parked, the trip over: the blue square with a white P. */
export const ParkSign = tile(
  '#2f6fd6',
  <path d="M6.3 11.4V4.6h2.4a2 2 0 0 1 0 4H6.3" strokeWidth="1.9" />,
);

/*
 * The same tiles for what a unit did, so a day's sums on its timeline read in the signs' colours.
 * Only those places draw them; every other icon stays a line.
 */

/** A trip, or how far: a white road bending across the tile, its centre line dashed. */
export const RoadSign = tile(
  '#4f5866',
  <g strokeLinecap="butt">
    <path d="M5.2 13.4C5.6 9 10.6 8 10.2 2.6" strokeWidth="3.6" />
    <path
      d="M5.2 13.4C5.6 9 10.6 8 10.2 2.6"
      stroke="#4f5866"
      strokeWidth=".8"
      strokeDasharray="1.4 1.2"
    />
  </g>,
);

/** How long: a white watch face. */
export const WatchSign = tile(
  '#d98b1a',
  <>
    <circle cx="8" cy="8" r="4.4" fill="#fff" stroke="none" />
    <path d="M8 5.6V8l1.6 1.1" stroke="#d98b1a" strokeWidth="1.3" />
  </>,
);
