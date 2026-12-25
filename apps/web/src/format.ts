// The formatters every screen needs, built on Intl rather than a date library.
// A moment is written in the reader's zone unless the caller names another.
// One locale and one pattern for every date on every screen: "2 Dec 2026, 09:09".

import type { Measurement } from '@routly/contract';
import {
  convertSensorValue,
  DAY_MS,
  DAY_S,
  dayIn,
  fromDistance,
  fromSpeed,
  HOUR_S,
  MINUTE_MS,
  MINUTE_S,
  measurementOf,
  measurementUnits,
  PLAIN_MEASUREMENT,
  SECOND_MS,
  shiftDay,
  toDistance,
  toSpeed,
  toTemperature,
  UNIT_TEXT,
  wallAt,
} from '@routly/contract/plain';
import { m } from '@/paraglide/messages.js';
import { timeZone } from './readerZone';

export { timeZone };

export const LOCALE = 'en-GB';
const DAY: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' };
const TIME: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
const SECOND: Intl.DateTimeFormatOptions = { ...TIME, second: '2-digit' };

/** A formatter for a pattern, one kept for each zone it is asked in. */
function written(pattern: Intl.DateTimeFormatOptions) {
  const made = new Map<string, Intl.DateTimeFormat>();
  return (value: Date | number, zone = timeZone()): string => {
    let format = made.get(zone);
    if (!format) {
      format = new Intl.DateTimeFormat(LOCALE, { ...pattern, timeZone: zone });
      made.set(zone, format);
    }
    return format.format(value);
  };
}

const dayTime = written({ ...DAY, ...TIME });
const hhmm = written(TIME);
const hhmmss = written(SECOND);
const stampExact = written({ ...DAY, ...SECOND });
const dateOnly = written(DAY);
const dayName = written({ weekday: 'short', ...DAY });
const weekDay = written({ weekday: 'short', day: 'numeric', month: 'short' });
const weekdayOnly = written({ weekday: 'short' });
const dayMonth = written({ day: 'numeric', month: 'short' });
const monthYear = written({ month: 'long', year: 'numeric' });
const shortMonth = written({ month: 'short', year: 'numeric' });

/// A "YYYY-MM-DD" is a day of the calendar and no moment: it is written in UTC from its UTC midnight,
/// which gives the same day in every zone.
const midnight = (ymd: string) => Date.parse(`${ymd}T00:00:00.000Z`);

/** A moment as a file carries it, "2026-12-02 09:09" on the reader's clock. */
export const fileStamp = (ms: number) => fileStampExact(ms).slice(0, 16);

/** The same with its seconds, "2026-12-02 09:09:31". */
export const fileStampExact = (ms: number) =>
  new Date(wallAt(ms, timeZone())).toISOString().slice(0, 19).replace('T', ' ');

/** An instant follows the reader's zone; only a bare YYYY-MM-DD is an invariant calendar day. */
export function date(value: Date | string): string {
  const bare = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
  return dateOnly(bare ? midnight(value as string) : new Date(value), bare ? 'UTC' : undefined);
}

/** "Wed 9 Dec", a "YYYY-MM-DD" where the year is plain. */
export const dayHeading = (ymd: string): string => weekDay(midnight(ymd), 'UTC');

/** "Wed" and "9 Dec", the two halves a strip of days writes apart. */
export const weekdayOf = (ymd: string): string => weekdayOnly(midnight(ymd), 'UTC');
export const dayMonthOf = (ymd: string): string => dayMonth(midnight(ymd), 'UTC');

export function at(iso: string | null): string {
  return iso ? dayTime(new Date(iso)) : '—';
}

/** Time of day on its own: a timeline and a trip list already say which day it is. */
export function clock(iso: string | null): string {
  return iso ? hhmm(new Date(iso)) : '—';
}

/// Seconds matter only where rows are seconds apart, which is the message table and its detail.
export function clockExact(iso: string | null): string {
  return iso ? hhmmss(new Date(iso)) : '—';
}

export function atExact(iso: string | null): string {
  return iso ? stampExact(new Date(iso)) : '—';
}

export function dayTitle(iso: string): string {
  return dayName(new Date(iso));
}

/** "Wed 9 Dec · 07:51:37": the moment under a chart's cursor, on any day of its window. */
export function dayClock(iso: string): string {
  return `${weekDay(new Date(iso))} · ${hhmmss(new Date(iso))}`;
}

/** "10 Dec, 10:23": a moment in a list grouped by month, whose heading already gives the year. */
export function dayAt(iso: string | null, zone = timeZone()): string {
  return iso ? `${dayMonth(new Date(iso), zone)}, ${hhmm(new Date(iso), zone)}` : '—';
}

/** "3 Dec": a card's day, where the year is plain from the list it sits in. */
export function dayShort(iso: string): string {
  return dayMonth(new Date(iso));
}

export function ago(iso: string | null): string {
  if (!iso) return m.labels_text_never();
  const diff = Math.round((Date.now() - new Date(iso).getTime()) / SECOND_MS);
  // A moment still to come, such as when retention will take a file, reads forward.
  const ahead = diff < -60;
  const seconds = Math.abs(diff);
  let span: string;
  if (seconds < 90) span = `${seconds}s`;
  else {
    const minutes = Math.round(seconds / MINUTE_S);
    if (minutes < 60) span = `${minutes}m`;
    else if (seconds < 172_800) span = `${Math.round(seconds / HOUR_S)}h`;
    else span = `${Math.round(seconds / DAY_S)}d`;
  }
  if (ahead) return m.labels_text_in_span({ span });
  return m.labels_text_span_ago({ span: diff < 90 ? `${Math.max(0, diff)}s` : span });
}

export function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (Math.round(kb) < 1024) return `${num(kb)} kB`;
  const mb = kb / 1024;
  if (Math.round(mb * 10) / 10 < 1024) return `${num(mb, 1)} MB`;
  return `${num(mb / 1024, 2)} GB`;
}

/** A running or elapsed clip: "3:07". Minutes past an hour keep counting, because a recording does. */
export function mmss(ms: number): string {
  const total = Math.max(0, Math.floor(ms / SECOND_MS));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/// Whole hours everywhere: a tenth of an hour is six minutes, which says nothing about an engine
/// that has run for thousands of them, and three screens showing the same figure differently did.
export function hours(h: number): string {
  return `${num(h)} h`;
}

export function seconds(ms: number): string {
  return ms > 0 ? `${Math.round(ms / SECOND_MS)}s` : '—';
}

/** A span a person reads at a glance: how long a unit has been idle, how long a trip took. */
export function span(ms: number): string {
  const total = Math.max(0, ms);
  if (total < MINUTE_MS) {
    const n = Math.round(total / SECOND_MS);
    return n < 60 ? `${n}s` : '1m';
  }
  const minutes = Math.round(total / MINUTE_MS);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 === 0 ? `${hours}h` : `${hours}h ${minutes % 60}m`;
  const days = Math.floor(hours / 24);
  return hours % 24 === 0 ? `${days}d` : `${days}d ${hours % 24}h`;
}

/// The units the signed-in person reads in. The shell sets them from `me` before any screen
/// renders, so a formatter reads them instead of every call site threading them through.
let reading: Measurement = PLAIN_MEASUREMENT;
export function setMeasurement(next: Measurement) {
  reading = measurementOf(next);
}
export const currentMeasurement = (): Measurement => reading;

/// The display text of every quantity in the signed-in person's units.
export const readingUnits = () => measurementUnits(reading);

/// A stored value in the person's unit, and a typed value back to the stored metric one.
export const showSpeed = (kmh: number) => toSpeed(kmh, reading.speed);
export const storeSpeed = (shown: number) => fromSpeed(shown, reading.speed);
export const showDistance = (km: number) => toDistance(km, reading.distance);
export const storeDistance = (shown: number) => fromDistance(shown, reading.distance);

/// A converted figure as a form field shows it: at most two decimals, no trailing zeros.
export const fieldNumber = (value: number) => String(Math.round(value * 100) / 100 || 0);

/// A sensor's unit as the person reads it; a unit this measurement does not know stays as it is.
export const sensorUnit = (unit: string) => convertSensorValue(0, unit, reading).unit;

/// The reader's thousands separator, from their look. The decimal mark is a point in every mode.
const SEPARATORS = { none: '', space: '\u00a0', comma: ',' } as const;
let separator: string = SEPARATORS.none;
export function setThousands(mode: keyof typeof SEPARATORS) {
  separator = SEPARATORS[mode];
}

const grouped = [0, 1, 2].map(
  (digits) =>
    new Intl.NumberFormat(LOCALE, {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }),
);
/** Every figure the console prints: rounded to `digits`, grouped as the reader chose. */
export function num(value: number, digits: 0 | 1 | 2 = 0): string {
  // en-GB groups with a comma and marks decimals with a point, so every comma is a group mark.
  // Rounded first, with `|| 0` so that a value rounding to zero from below does not print "-0".
  const rounded = Math.round(value * 10 ** digits) / 10 ** digits || 0;
  return (grouped[digits] as Intl.NumberFormat).format(rounded).replace(/,/g, separator);
}

/** Distance in the reader's unit: the engine always answers in kilometres. */
export function dist(km: number, digits: 0 | 1 = 1): string {
  return `${num(toDistance(km, reading.distance), digits)} ${UNIT_TEXT.distance[reading.distance]}`;
}

/** One coordinate to the 5 places (about a metre) the console shows a position in. */
export const coord = (degrees: number): string => degrees.toFixed(5);

export const coords = (lat: number, lon: number): string => `${coord(lat)}, ${coord(lon)}`;

/** Where a fix is on the map, or null while the device has not reported one. */
export const spotOf = (position: { latitude: number | null; longitude: number | null }) =>
  position.latitude !== null && position.longitude !== null
    ? { lat: position.latitude, lon: position.longitude }
    : null;

export function speed(kmh: number | null): string {
  if (kmh === null) return '—';
  return `${num(toSpeed(kmh, reading.speed))} ${UNIT_TEXT.speed[reading.speed]}`;
}

/** Temperature in the reader's unit: the server always answers in degrees Celsius. */
export function temperature(celsius: number): string {
  const { temperature: unit } = reading;
  return `${num(toTemperature(celsius, unit), 1)} ${UNIT_TEXT.temperature[unit]}`;
}

/** The first letters of a name, for the circle that stands in for a face. */
export function initials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((word) => word[0]?.toUpperCase())
      .join('') || '?'
  );
}

/** Event types, statuses and column keys arrive as the server names them, which is snake_case. */
export function label(type: string): string {
  return type.replace(/_/g, ' ');
}

/** YYYY-MM-DD, the day a moment falls on for the reader. */
export const day = (moment: Date): string => dayIn(moment.getTime(), timeZone());

const regions = new Intl.DisplayNames(LOCALE, { type: 'region' });
/** "Netherlands" for `NL`; a code Intl has no name for stays as it is. */
export const country = (code: string): string => regions.of(code) ?? code;

/** The month a moment falls in, as a list's group heading: "December 2026". */
export function month(iso: string): string {
  return monthYear(new Date(iso));
}

/** A time of today as the clock, an earlier one with its day. */
export function stamp(iso: string): string {
  return day(new Date(iso)) === day(new Date()) ? clock(iso) : at(iso);
}

/** The ISO week a day belongs to, Monday first, written as the report engine writes it. */
export function isoWeek(ymd: string): string {
  const thursday = new Date(Date.parse(`${ymd}T00:00:00.000Z`));
  thursday.setUTCDate(thursday.getUTCDate() + 4 - (thursday.getUTCDay() || 7));
  const first = Date.UTC(thursday.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((thursday.getTime() - first) / DAY_MS + 1) / 7);
  return `${thursday.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

/**
 * A time bucket as the report engine names it, as a chart's axis reads it: "29 Nov" for a day,
 * "Week of 23 Nov" for an ISO week (its Monday), "Nov 2026" for a month. Anything else is as given.
 */
export function bucket(value: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return dayMonthOf(value);
  const week = /^(\d{4})-W(\d{2})$/.exec(value);
  if (week) {
    // The fourth of January is always in week one; its Monday starts the ISO year.
    const jan4 = `${week[1]}-01-04`;
    const weekday = (new Date(midnight(jan4)).getUTCDay() + 6) % 7;
    const monday = shiftDay(jan4, (Number(week[2]) - 1) * 7 - weekday);
    return m.labels_text_week_of({ day: dayMonthOf(monday) });
  }
  if (/^\d{4}-\d{2}$/.test(value)) return shortMonth(midnight(`${value}-01`), 'UTC');
  return value;
}

/**
 * What a figure is counted in, beside it: the unit its column's key names ("km" for distanceKm),
 * else the column's own label in lower case, so a figure reads "133.5 km" or "157 events".
 */
export function measureLabel(key: string | undefined, label: string): string {
  if (key && /Kmh$/.test(key)) return UNIT_TEXT.speed[reading.speed];
  if (key && /Km$/.test(key)) return UNIT_TEXT.distance[reading.distance];
  if (key && /Hours$/.test(key)) return 'h';
  if (label === label.toUpperCase()) return label;
  return label.charAt(0).toLowerCase() + label.slice(1);
}
