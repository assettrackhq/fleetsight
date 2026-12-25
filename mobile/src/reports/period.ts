// The days a report runs over. The route takes two inclusive local calendar days, not instants,
// so the phone asks for whole days in the reader's zone.
import { dayStamp } from '@/lib/readerTime';

export const PERIOD_PRESETS = [
  { key: 'today', label: 'Today' },
  { key: 'yesterday', label: 'Yesterday' },
  { key: 'week', label: 'Last 7 days' },
  { key: 'month', label: 'Last 30 days' },
] as const;

export type PeriodKey = (typeof PERIOD_PRESETS)[number]['key'];
export const DEFAULT_PERIOD: PeriodKey = 'week';

const BACK: Record<PeriodKey, number> = {
  today: 0,
  yesterday: 1,
  week: 6,
  month: 29,
};

const shiftDay = (day: string, days: number): string =>
  new Date(Date.parse(`${day}T00:00:00.000Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** Both days are inclusive. A fixed `today` lets a test prove the arithmetic without a clock. */
export function periodRange(
  key: PeriodKey,
  zone?: string,
  today = dayStamp(0, zone),
): { from: string; to: string } {
  const from = shiftDay(today, -BACK[key]);
  return { from, to: key === 'yesterday' ? from : today };
}
