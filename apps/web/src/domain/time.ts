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
