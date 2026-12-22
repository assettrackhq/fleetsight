// Days as a calendar names them, and where one begins and ends in a time zone. Intl is the only
// zone database here, so a zone means whatever the tzdata this runtime was built with says.
import { DAY_MS, SECOND_MS } from './units.js';

const SHAPE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The day and the epoch millisecond its UTC midnight falls on, or null when the value is not a day.
 * V8 rolls 2026-02-30 forward to March, so a day that does not come back as itself is not a day.
 */
export function dayOf(value: unknown): { day: string; at: number } | null {
  if (typeof value !== 'string' || !SHAPE.test(value)) return null;
  const at = Date.parse(`${value}T00:00:00.000Z`);
  if (Number.isNaN(at)) return null;
  if (new Date(at).toISOString().slice(0, 10) !== value) return null;
  return { day: value, at };
}

/** The day `n` calendar days from `day`: arithmetic on the date alone, the same in every zone. */
export const shiftDay = (day: string, n: number): string =>
  new Date(Date.parse(`${day}T00:00:00.000Z`) + n * DAY_MS).toISOString().slice(0, 10);

const formats = new Map<string, Intl.DateTimeFormat>();

function formatIn(zone: string): Intl.DateTimeFormat {
  let found = formats.get(zone);
  if (!found) {
    found = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      weekday: 'short',
    });
    formats.set(zone, found);
  }
  return found;
}

/// Asked of the runtime rather than checked against a list of our own, for the reason above.
export function isZone(zone: string): boolean {
  try {
    formatIn(zone);
    return true;
  } catch {
    return false;
  }
}

/**
 * The zone a client's software named, spelled as this runtime spells it, or null when it is none. One
 * spelling for each zone keeps `formats` as small as the zone database, whatever a header holds.
 */
export function zoneNamed(raw: string | undefined): string | null {
  /// Intl also takes a bare offset (`+09:00`), which is not a zone.
  if (!raw || !/^[a-z]/i.test(raw)) return null;
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: raw }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

type Local = { day: string; hour: number; weekday: number; offset: number };

/** What a wall clock in `zone` reads at `ms`: the day, the hour, Sunday as 0, and its UTC offset. */
export function localAt(ms: number, zone: string): Local {
  const part: Record<string, string> = {};
  for (const one of formatIn(zone).formatToParts(ms)) part[one.type] = one.value;
  const day = `${part.year}-${part.month}-${part.day}`;
  const hour = Number(part.hour);
  const wall = Date.UTC(
    Number(part.year),
    Number(part.month) - 1,
    Number(part.day),
    hour,
    Number(part.minute),
    Number(part.second),
  );
  return {
    day,
    hour,
    weekday: WEEKDAY.indexOf(part.weekday ?? ''),
    offset: wall - Math.floor(ms / SECOND_MS) * SECOND_MS,
  };
}

export const dayIn = (ms: number, zone: string): string => localAt(ms, zone).day;

/**
 * The first instant of `day` in `zone`. The offset at UTC midnight is a guess that is wrong when
 * the clocks change that night, so the offset at the guess is tried too; of the two, the earlier
 * one that still reads as `day` wins, which is the first moment after a midnight a zone skips.
 */
export function dayStart(day: string, zone: string): number {
  const midnight = Date.parse(`${day}T00:00:00.000Z`);
  const first = midnight - localAt(midnight, zone).offset;
  const second = midnight - localAt(first, zone).offset;
  const fits = [first, second].filter((at) => dayIn(at, zone) === day);
  return fits.length > 0 ? Math.min(...fits) : first;
}

/** `day` in `zone` as a half-open span. A day the clocks change in is 23 or 25 hours long. */
export const daySpan = (day: string, zone: string): { start: number; end: number } => ({
  start: dayStart(day, zone),
  end: dayStart(shiftDay(day, 1), zone),
});

/** The wall clock in `zone` at `ms`, as the epoch millisecond UTC reads the same day and time at. */
export const wallAt = (ms: number, zone: string): number => ms + localAt(ms, zone).offset;

/**
 * The instant a wall clock in `zone` reads `wall`, which is written as `wallAt` writes it. The offsets
 * a day either side are the ones in force before and after any change near it. A time the clocks show
 * twice is the first of the two; one they skip is as far past the change as it is past the gap's start.
 */
export function instantOf(wall: number, zone: string): number {
  const before = wall - localAt(wall - DAY_MS, zone).offset;
  const after = wall - localAt(wall + DAY_MS, zone).offset;
  const fits = [before, after].filter((at) => wallAt(at, zone) === wall);
  return fits.length > 0 ? Math.min(...fits) : before;
}
