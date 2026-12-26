// Calendar days on tachograph due dates are the wire's `YYYY-MM-DD` values, never instants: noon
// UTC keeps the printed day independent of the phone's timezone.
import type { TachoDue, TachoLockGap } from '@/api/schema';
import { TACHO_DUE } from '@/domain/meta';
import { dateTime, dayLabel } from '@/lib/format';
import type { Choice } from '@/ui';

export type TachoSubject = TachoDue['subject'];
export type TachoState = TachoDue['state'];

export const SUBJECT_FILTERS: Choice<TachoSubject>[] = [
  { value: 'vehicle', label: 'Vehicle units' },
  { value: 'driver', label: 'Driver cards' },
];

export const STATE_FILTERS: Choice<TachoState>[] = (['overdue', 'soon', 'ok'] as const).map(
  (value) => ({ value, label: TACHO_DUE[value].label }),
);

export const isSubject = (value: string): value is TachoSubject =>
  value === 'vehicle' || value === 'driver';

/** A bare `YYYY-MM-DD` day as a reader's calendar label; no timezone shift is possible. */
export const calendarDay = (day: string): string => dayLabel(day, 'UTC');

export const lockGapText = (gap: TachoLockGap, zone?: string): string => {
  const from = gap.lockIn ? dateTime(gap.lockIn, zone) : 'unknown start';
  const to = gap.lockOut ? dateTime(gap.lockOut, zone) : 'still locked';
  return `${from} to ${to}`;
};
