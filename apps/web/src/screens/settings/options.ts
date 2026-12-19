// The words for the contract's appearance values the console offers; a value without one fails
// type-check.

import type { Appearance } from '@fleetsight/contract';
import { m } from '@/paraglide/messages.js';

/// Values of the fixed base, corners, curve, chart switches, shadow, density, text size and
/// removed chart styles: the console no longer offers them.
type Labelled = Exclude<
  Extract<Appearance[keyof Appearance], string>,
  | 'comfortable'
  | 'compact'
  | 'small'
  | 'normal'
  | 'large'
  | 'flat'
  | 'raised'
  | 'sharp'
  | 'soft'
  | 'round'
  | 'wide'
  | 'neutral'
  | 'stone'
  | 'zinc'
  | 'slate'
  | 'gradient'
  | 'segments'
  | 'neon'
  | 'smooth'
  | 'straight'
  | 'step'
>;

const LABELS: Record<Labelled, () => string> = {
  none: m.common_badge_none,
  light: m.settings_select_look_light,
  dark: m.settings_select_look_dark,
  system: m.settings_select_look_system,
  brand: m.settings_select_look_brand,
  blue: m.settings_select_look_blue,
  violet: m.settings_select_look_violet,
  teal: m.settings_select_look_teal,
  green: m.settings_select_look_green,
  amber: m.settings_select_look_amber,
  orange: m.settings_select_look_orange,
  rose: m.settings_select_look_rose,
  full: m.settings_select_look_full,
  space: m.settings_select_look_space,
  comma: m.settings_select_look_comma,
  default: m.settings_select_look_default,
  contrast: m.settings_select_look_contrast,
  mono: m.settings_select_look_mono,
  cool: m.settings_select_look_cool,
  warm: m.settings_select_look_warm,
  earth: m.settings_select_look_earth,
  plain: m.settings_select_look_plain,
  hatch: m.settings_select_look_hatch,
};

export const optionsOf = <T extends Labelled>(values: readonly T[]) =>
  values.map((value) => ({ value, label: LABELS[value]() }));
