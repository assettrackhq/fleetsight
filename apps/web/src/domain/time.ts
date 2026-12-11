import { day } from '@/format';

export const SECOND_MS = 1000;
export const MINUTE_MS = 60 * SECOND_MS;
export const HOUR_MS = 60 * MINUTE_MS;
export const DAY_MS = 86_400_000;

/** A moment in ms as the ISO string the formatters and the API take. */
export const iso = (t: number) => new Date(t).toISOString();

/** Today as the YYYY-MM-DD a date picker shows, in the browser's own day. */
export const todayYmd = () => day(new Date());

/** The last `days` days, today included, as the from/to pair a date bar starts on. */
export function lastDays(days: number): { from: string; to: string } {
  return { from: day(new Date(Date.now() - (days - 1) * DAY_MS)), to: todayYmd() };
}
