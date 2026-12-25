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
export function zoneNamed(raw: string | null | undefined): string | null {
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

/** The wall clock in `zone` at `ms`, as the epoch millisecond UTC reads the same day and time at. */
export const wallAt = (ms: number, zone: string): number => ms + localAt(ms, zone).offset;

/// What `wall` is under the offset in force before any change of the clocks near it, and after.
const readings = (wall: number, zone: string): [number, number] => [
  wall - localAt(wall - DAY_MS, zone).offset,
  wall - localAt(wall + DAY_MS, zone).offset,
];

/**
 * Every instant a wall clock in `zone` reads `wall`, which is written as `wallAt` writes it, earliest
 * first: one, two for a time the clocks show twice, none for one they skip.
 */
export const instantsOf = (wall: number, zone: string): number[] =>
  [...new Set(readings(wall, zone))]
    .filter((at) => wallAt(at, zone) === wall)
    .sort((a, b) => a - b);

/**
 * The instant a wall clock in `zone` reads `wall`: the first of two, and for a time the clocks skip, as
 * far past the change as it is past the gap's start.
 */
export const instantOf = (wall: number, zone: string): number =>
  instantsOf(wall, zone)[0] ?? readings(wall, zone)[0];

/**
 * The first instant of `day` in `zone`: the first of two midnights where the clocks go back over one,
 * and the first moment after a midnight the zone skips.
 */
export function dayStart(day: string, zone: string): number {
  const both = readings(Date.parse(`${day}T00:00:00.000Z`), zone);
  const fits = both.filter((at) => dayIn(at, zone) === day);
  return fits.length > 0 ? Math.min(...fits) : both[0];
}

/** `day` in `zone` as a half-open span. A day the clocks change in is 23 or 25 hours long. */
export const daySpan = (day: string, zone: string): { start: number; end: number } => ({
  start: dayStart(day, zone),
  end: dayStart(shiftDay(day, 1), zone),
});

/** After the first midnight a rollback can briefly return to yesterday (Casey, March 2010).
 * Locate that interval between the two midnights. An ordinary repeated hour stays on one date.
 */
export function previousDayReturn(midnight: number, zone: string) {
  const wall = wallAt(midnight, zone);
  if (wall % DAY_MS !== 0) return null;
  const [, end] = instantsOf(wall, zone);
  if (end === undefined || end <= midnight || dayIn(end - 1, zone) === dayIn(midnight, zone))
    return null;
  let start = midnight;
  let high = end - 1;
  while (start < high) {
    const mid = start + Math.floor((high - start) / 2);
    if (wallAt(mid, zone) < wall) high = mid;
    else start = mid + 1;
  }
  return { start, end };
}
