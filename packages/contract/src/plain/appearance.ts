// The values a console look is made of, and the look nobody has changed. No zod in here: the
// console reads these before it paints, and a schema would put its parser in the first download.

import type { Appearance } from '../appearance.js';

/** `system` follows the operating system, and keeps following it as the day turns. */
export const THEMES = ['light', 'dark', 'system'] as const;
export type Theme = (typeof THEMES)[number];

/// The one hue the console acts in: a button, a focus ring, a link. Each set is checked against
/// both surfaces, so an accent is picked from the list rather than typed in as a colour. `brand`
/// is the organisation's own colour, and the console's blue where the organisation set none.
export const ACCENTS = [
  'brand',
  'blue',
  'violet',
  'teal',
  'green',
  'amber',
  'orange',
  'rose',
] as const;
export type Accent = (typeof ACCENTS)[number];

/** How much air a row of a table is given. `compact` is the same table, shorter. */
export const DENSITIES = ['comfortable', 'compact'] as const;
export type Density = (typeof DENSITIES)[number];

/** The root font size everything else is measured from. */
export const SCALES = ['small', 'normal', 'large'] as const;
export type Scale = (typeof SCALES)[number];

/// How round a corner is, from square to the roundest a card can take.
export const RADII = ['none', 'sharp', 'soft', 'round', 'wide'] as const;
export type Radius = (typeof RADII)[number];

/// `system` honours the operating system's own request for less motion; the other two answer it
/// for this console only, because a person may want the console still and the rest of the desktop not.
export const MOTIONS = ['system', 'full', 'none'] as const;
export type Motion = (typeof MOTIONS)[number];

/// The grey every surface, border and line of text is drawn from: the same lightness steps with a
/// breath of hue in them, so a base is picked from the list and contrast never moves with it.
export const BASES = ['neutral', 'stone', 'zinc', 'slate'] as const;
export type Base = (typeof BASES)[number];

/// How far a card stands off the page.
export const SHADOWS = ['flat', 'soft', 'raised'] as const;
export type Shadow = (typeof SHADOWS)[number];

/// The series hues. Each set is checked for colour-blind separation and for contrast against its
/// own mode's card, which is why this is a list of sets and not a colour picker.
export const PALETTES = ['default', 'contrast', 'mono', 'cool', 'warm', 'earth'] as const;
export type Palette = (typeof PALETTES)[number];

/// How every chart draws its marks. `plain` is solid ink; `gradient` fades each mark and lights the
/// peak; `segments` builds a length out of small squares, so it reads as a count; `hatch` outlines
/// and hatches, which survives print and greyscale; `neon` glows, and is drawn as `gradient` on a
/// light surface because a glow there is only a blur.
export const CHART_STYLES = ['plain', 'gradient', 'segments', 'hatch', 'neon'] as const;
export type ChartStyle = (typeof CHART_STYLES)[number];

/// How a line joins its points. `straight` and `step` are the plainer readings of the same answer.
export const CURVES = ['smooth', 'straight', 'step'] as const;
export type Curve = (typeof CURVES)[number];

/// What sits between the thousands of a figure: "58432.0 km", "58 432.0 km" or "58,432.0 km".
/// The decimal mark is a point in all three.
export const THOUSANDS = ['none', 'space', 'comma'] as const;
export type Thousands = (typeof THOUSANDS)[number];

/**
 * The console as it was checked: every reader starts here, and `Reset` comes back to it. The
 * answer is strict, so a console that stored an older shape is parsed against this and the fields
 * it never heard of take these values.
 */
export const PLAIN_APPEARANCE: Appearance = {
  theme: 'light',
  accent: 'brand',
  density: 'comfortable',
  scale: 'normal',
  radius: 'soft',
  base: 'neutral',
  shadow: 'soft',
  motion: 'system',
  palette: 'default',
  style: 'plain',
  curve: 'smooth',
  grid: true,
  labels: false,
  area: true,
  markers: false,
  thousands: 'none',
};

/** Every field with a fixed set of values, and the set. The rest of `Appearance` are switches. */
export const APPEARANCE_CHOICES = {
  theme: THEMES,
  accent: ACCENTS,
  density: DENSITIES,
  scale: SCALES,
  radius: RADII,
  base: BASES,
  shadow: SHADOWS,
  motion: MOTIONS,
  palette: PALETTES,
  style: CHART_STYLES,
  curve: CURVES,
  thousands: THOUSANDS,
} as const satisfies Partial<Record<keyof Appearance, readonly string[]>>;

/** One stored field read back: its value when `appearance` would accept it, otherwise undefined. */
export function readAppearanceField<K extends keyof Appearance>(
  key: K,
  value: unknown,
): Appearance[K] | undefined {
  const choices: readonly unknown[] | undefined = (
    APPEARANCE_CHOICES as Record<string, readonly unknown[]>
  )[key];
  const fits = choices ? choices.includes(value) : typeof value === typeof PLAIN_APPEARANCE[key];
  return fits ? (value as Appearance[K]) : undefined;
}
