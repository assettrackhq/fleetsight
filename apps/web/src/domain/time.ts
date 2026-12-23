import { dayIn, instantOf, shiftDay } from '@routly/contract/plain';
import { fileStamp, timeZone } from '@/format';

export {
  DAY_MS,
  DAY_S,
  HOUR_MS,
  HOUR_S,
  MINUTE_MS,
  MINUTE_S,
  SECOND_MS,
} from '@routly/contract/plain';

const STAMP = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/;

/**
 * The moment of an instant a report cell carries, "2026-03-01 09:00" in UTC; null for any other
 * text. Day, hour and week buckets are shaped otherwise: they are the install's zone, not instants.
 */
export const stampMs = (cell: unknown): number | null =>
  typeof cell === 'string' && STAMP.test(cell) ? Date.parse(`${cell.replace(' ', 'T')}:00Z`) : null;

/** A moment in ms as the ISO string the formatters and the API take. */
export const iso = (t: number) => new Date(t).toISOString();

/** Today as the YYYY-MM-DD a date picker shows: the reader's day, or the day in `zone`. */
export const todayYmd = (zone = timeZone()) => dayIn(Date.now(), zone);

/** The last `days` days, today included, as the from/to pair a date bar starts on. */
export function lastDays(days: number, zone = timeZone()): { from: string; to: string } {
  const today = todayYmd(zone);
  return { from: shiftDay(today, 1 - days), to: today };
}

/** What a datetime-local field reads and writes: the reader's own day and minute. */
export const toLocalInput = (iso: string): string => fileStamp(Date.parse(iso)).replace(' ', 'T');

/**
 * The instant a datetime-local field names, or null while it is empty or unfinished. A field that still
 * shows `was` means that very moment: its text drops the seconds, and which pass of an hour shown twice.
 */
export const fromLocalInput = (value: string, was?: string | null): string | null => {
  if (was && toLocalInput(was) === value) return was;
  const wall = Date.parse(`${value}Z`);
  return Number.isNaN(wall) ? null : iso(instantOf(wall, timeZone()));
};
