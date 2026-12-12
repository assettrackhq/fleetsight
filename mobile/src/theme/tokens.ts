// The system palette iOS draws itself with, written out because React Native does not resolve
// UIColor names. Every value is Apple's own: a screen asking for `danger` gets systemRed, so the
// app reads as part of the phone rather than as a page rendered on it.

import { StyleSheet } from 'react-native';

export type Mode = 'light' | 'dark';

/** What a colour means, never which colour it is. A screen asks for a tone. */
export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'accent' | 'quiet';

export interface Palette {
  /** systemGroupedBackground: the page a list of cards stands on. */
  background: string;
  /** label */
  foreground: string;
  /** secondarySystemGroupedBackground: the card itself. */
  card: string;
  /** tertiarySystemGroupedBackground: a surface inside a card. */
  muted: string;
  /** secondaryLabel */
  mutedForeground: string;
  /** tertiaryLabel: a chevron, a placeholder, a disabled word. */
  faint: string;
  /** systemFill: a pressed row, a segmented track, an unfilled control. */
  subtle: string;
  /** The chosen segment of a segmented control, which is raised in light and lighter in dark. */
  thumb: string;
  primary: string;
  primaryForeground: string;
  accent: string;
  accentForeground: string;
  /** separator, which is translucent so it darkens whatever it lies on. */
  border: string;
  /** opaqueSeparator, for a line that may not let the layer below through. */
  input: string;
  success: string;
  warning: string;
  danger: string;
  info: string;
  /** systemGray: a state that is neither good nor bad, which most of them are. */
  quiet: string;
  overlay: string;
}

export const PALETTE: Record<Mode, Palette> = {
  light: {
    background: '#f2f2f7',
    foreground: '#000000',
    card: '#ffffff',
    muted: '#f2f2f7',
    mutedForeground: 'rgba(60, 60, 67, 0.6)',
    faint: 'rgba(60, 60, 67, 0.3)',
    subtle: 'rgba(120, 120, 128, 0.12)',
    thumb: '#ffffff',
    primary: '#000000',
    primaryForeground: '#ffffff',
    accent: '#007aff',
    accentForeground: '#ffffff',
    border: 'rgba(60, 60, 67, 0.29)',
    input: '#c6c6c8',
    success: '#34c759',
    warning: '#ff9500',
    danger: '#ff3b30',
    info: '#007aff',
    quiet: '#8e8e93',
    overlay: 'rgba(0, 0, 0, 0.4)',
  },
  dark: {
    background: '#000000',
    foreground: '#ffffff',
    card: '#1c1c1e',
    muted: '#2c2c2e',
    mutedForeground: 'rgba(235, 235, 245, 0.6)',
    faint: 'rgba(235, 235, 245, 0.3)',
    subtle: 'rgba(120, 120, 128, 0.24)',
    thumb: '#636366',
    primary: '#ffffff',
    primaryForeground: '#000000',
    accent: '#0a84ff',
    accentForeground: '#ffffff',
    border: 'rgba(84, 84, 88, 0.65)',
    input: '#38383a',
    success: '#30d158',
    warning: '#ff9f0a',
    danger: '#ff453a',
    info: '#0a84ff',
    quiet: '#8e8e93',
    overlay: 'rgba(0, 0, 0, 0.55)',
  },
};

export const toneColor = (palette: Palette, tone: Tone): string =>
  tone === 'neutral' ? palette.foreground : palette[tone];

/** What text and glyphs are drawn in: a tone, or the two greys a line steps back with. */
export type Ink = Tone | 'muted' | 'faint';

export const inkColor = (palette: Palette, ink?: Ink): string =>
  ink === undefined
    ? palette.foreground
    : ink === 'muted'
      ? palette.mutedForeground
      : ink === 'faint'
        ? palette.faint
        : toneColor(palette, ink);

/** A tone as the faint fill iOS puts behind a quiet control: the colour at one eighth. */
export const tint = (colour: string): string => `${colour}1f`;

/**
 * Colours that do not follow light and dark: video is black in either, and what is drawn over it
 * or over a coloured badge is white in either.
 */
export const FIXED = {
  ink: '#ffffff',
  inkDim: 'rgba(255, 255, 255, 0.7)',
  ground: '#000000',
  still: '#1c1c1e',
} as const;

/** The two keyless basemaps, which is the whole reason there is no map account to hold. */
export const BASEMAP: Record<Mode, string> = {
  light: 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json',
  dark: 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json',
};

export const SPACE = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;

/** The margin iOS keeps between content and the edge of a phone screen. */
export const GUTTER = SPACE.lg;

/** The smallest square a finger is given, from the Human Interface Guidelines. */
export const TOUCH = 44;

/** The text scale of the first accessibility size (28 pt body over 17): rows stack from here on. */
export const ACCESSIBLE_SCALE = 1.6;

/** One pixel on this screen, which is what a list separator is. */
export const HAIRLINE = StyleSheet.hairlineWidth;

// A squircle, not a rounded rectangle: every surface sets borderCurve 'continuous', and these are
// the radii the system uses for an inset grouped list, a tinted button and a pill.
export const RADIUS = { sm: 8, md: 12, lg: 16, xl: 22, pill: 999 } as const;

/** The two elevations: a control floating over a map, and the chosen segment of a picker. */
export const LIFT = { boxShadow: '0 4px 12px rgba(0, 0, 0, 0.16)' } as const;
export const THUMB = { boxShadow: '0 1px 3px rgba(0, 0, 0, 0.12)' } as const;
