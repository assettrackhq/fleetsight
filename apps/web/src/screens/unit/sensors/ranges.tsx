// The sections that hold a sensor's numbers: the intervals a value reads as, and its limits (the
// bounds it is valid between and the table it is calibrated through). Neither has rows yet, so a
// number sensor's panel shows neither section.

import type { SectionProps } from './sections';

/** A number sensor's "Reads as": the intervals, first match wins. */
export function IntervalsSection(_: SectionProps) {
  return null;
}

/** Bounds and calibration. */
export function LimitsSection(_: SectionProps) {
  return null;
}
