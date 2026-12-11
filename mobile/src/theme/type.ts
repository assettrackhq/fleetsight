// The iOS type scale. A screen asks for the part a line plays — a body, a footnote, a title — and
// never for a number, because the numbers are Apple's and the phone is allowed to change them.
import type { TextStyle } from 'react-native';

export interface Face {
  fontSize: number;
  lineHeight: number;
  fontWeight: TextStyle['fontWeight'];
  /** How far Dynamic Type may stretch this role before a row stops being a row. */
  maxScale: number;
  letterSpacing: number;
}

/**
 * Sizes, line heights and tracking are the system text styles at the default Dynamic Type step.
 * The tracking matters more than it looks: San Francisco tightens as it grows and loosens as it
 * shrinks, so body set at zero tracking reads as a web page in a phone, not as a phone.
 * Roles that lay a screen out are capped tighter than roles that only carry prose, so a large
 * accessibility step grows the words without breaking the grid they sit in.
 */
export const TYPE = {
  caption: { fontSize: 12, lineHeight: 16, fontWeight: '400', maxScale: 1.6, letterSpacing: 0 },
  footnote: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '400',
    maxScale: 1.8,
    letterSpacing: -0.08,
  },
  subhead: { fontSize: 15, lineHeight: 20, fontWeight: '400', maxScale: 1.8, letterSpacing: -0.24 },
  callout: { fontSize: 16, lineHeight: 21, fontWeight: '400', maxScale: 1.8, letterSpacing: -0.32 },
  body: { fontSize: 17, lineHeight: 22, fontWeight: '400', maxScale: 2, letterSpacing: -0.43 },
  headline: {
    fontSize: 17,
    lineHeight: 22,
    fontWeight: '600',
    maxScale: 1.6,
    letterSpacing: -0.43,
  },
  title3: { fontSize: 20, lineHeight: 25, fontWeight: '600', maxScale: 1.5, letterSpacing: -0.45 },
  title2: { fontSize: 22, lineHeight: 28, fontWeight: '700', maxScale: 1.4, letterSpacing: -0.5 },
  title1: { fontSize: 28, lineHeight: 34, fontWeight: '700', maxScale: 1.3, letterSpacing: -0.6 },
  large: { fontSize: 34, lineHeight: 41, fontWeight: '700', maxScale: 1.2, letterSpacing: -0.7 },
  /** A section heading over a group of rows: the quiet line Settings puts above every card. */
  section: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '400',
    maxScale: 1.6,
    letterSpacing: -0.08,
  },
} as const satisfies Record<string, Face>;

export type Role = keyof typeof TYPE;
