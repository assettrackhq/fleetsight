import { day } from '@/format';

export {
  DAY_MS,
  DAY_S,
  HOUR_MS,
  HOUR_S,
  MINUTE_MS,
  MINUTE_S,
  SECOND_MS,
} from '@fleetsight/contract';

const STAMP = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/;

/**
 * The moment of an instant a report cell carries, "2026-03-01 09:00" in UTC; null for any other
 * text. Day, hour and week buckets are shaped otherwise: they are the install's zone, not instants.
 */
export const stampMs = (cell: unknown): number | null =>
  typeof cell === 'string' && STAMP.test(cell) ? Date.parse(`${cell.replace(' ', 'T')}:00Z`) : null;

/** A moment in ms as the ISO string the formatters and the API take. */
export const iso = (t: number) => new Date(t).toISOString();

/** Today as the YYYY-MM-DD a date picker shows, in the browser's own day. */
export const todayYmd = () => day(new Date());

/** The last `days` days, today included, as the from/to pair a date bar starts on. */
export function lastDays(days: number): { from: string; to: string } {
  const now = new Date();
  const first = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (days - 1));
  return { from: day(first), to: todayYmd() };
}
