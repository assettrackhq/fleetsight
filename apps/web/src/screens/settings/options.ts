// The words for the contract's appearance values; a value without one fails type-check.

import type { Appearance } from '@fleetsight/contract';
import { m } from '@/paraglide/messages.js';

const LABELS: Record<Extract<Appearance[keyof Appearance], string>, () => string> = {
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
  comfortable: m.settings_select_look_comfortable,
  compact: m.settings_select_look_compact,
  small: m.settings_select_look_small,
  normal: m.settings_select_look_normal,
  large: m.settings_select_look_large,
  sharp: m.settings_select_look_sharp,
  soft: m.settings_select_look_soft,
  round: m.settings_select_look_round,
  wide: m.settings_select_look_wide,
  neutral: m.settings_select_look_neutral,
  stone: m.settings_select_look_stone,
  zinc: m.settings_select_look_zinc,
  slate: m.settings_select_look_slate,
  flat: m.settings_select_look_flat,
  raised: m.settings_select_look_raised,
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
  gradient: m.settings_select_look_gradient,
  segments: m.settings_select_look_segments,
  hatch: m.settings_select_look_hatch,
  neon: m.settings_select_look_neon,
  smooth: m.settings_select_look_smooth,
  straight: m.settings_select_look_straight,
  step: m.settings_select_look_step,
};

export const optionsOf = <T extends keyof typeof LABELS>(values: readonly T[]) =>
  values.map((value) => ({ value, label: LABELS[value]() }));
