// The formatters every screen needs, built on Intl rather than a date library.
// Everything is shown in the browser's own time zone, which is where the fleet is.
// One locale and one pattern for every date on every screen: "2 Dec 2026, 09:09".

import {
  convertSensorValue,
  DAY_MS,
  DAY_S,
  fromDistance,
  fromSpeed,
  HOUR_S,
  type Measurement,
  MINUTE_MS,
  MINUTE_S,
  measurementOf,
  measurementUnits,
  PLAIN_MEASUREMENT,
  SECOND_MS,
  toDistance,
  toSpeed,
  toTemperature,
  UNIT_TEXT,
} from '@routly/contract';
import { m } from '@/paraglide/messages.js';

export const LOCALE = 'en-GB';
const DAY: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' };
const TIME: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
const dayTime = new Intl.DateTimeFormat(LOCALE, { ...DAY, ...TIME });
const hhmm = new Intl.DateTimeFormat(LOCALE, TIME);
const SECOND: Intl.DateTimeFormatOptions = { ...TIME, second: '2-digit' };
const hhmmss = new Intl.DateTimeFormat(LOCALE, SECOND);
const stampExact = new Intl.DateTimeFormat(LOCALE, { ...DAY, ...SECOND });
const dateOnly = new Intl.DateTimeFormat(LOCALE, DAY);
const dayName = new Intl.DateTimeFormat(LOCALE, { weekday: 'short', ...DAY });
const weekDay = new Intl.DateTimeFormat(LOCALE, {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});
const dayMonth = new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'short' });

/** The reader's time zone by name, "Europe/Warsaw". */
export const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** A moment as a file carries it, "2026-12-02 09:09" on the reader's clock. */
export const fileStamp = (ms: number) => `${day(new Date(ms))} ${hhmm.format(ms)}`;

/** A day on its own, "2 Dec 2026", from a Date or a "YYYY-MM-DD". */
export function date(value: Date | string): string {
  return dateOnly.format(typeof value === 'string' ? new Date(`${value}T00:00:00`) : value);
}

export function at(iso: string | null): string {
  return iso ? dayTime.format(new Date(iso)) : '—';
}

/** Time of day on its own: a timeline and a trip list already say which day it is. */
export function clock(iso: string | null): string {
  return iso ? hhmm.format(new Date(iso)) : '—';
}

/// Seconds matter only where rows are seconds apart, which is the message table and its detail.
export function clockExact(iso: string | null): string {
  return iso ? hhmmss.format(new Date(iso)) : '—';
}

export function atExact(iso: string | null): string {
  return iso ? stampExact.format(new Date(iso)) : '—';
}

export function dayTitle(iso: string): string {
  return dayName.format(new Date(iso));
}

/** "Wed 9 Dec · 07:51:37": the moment under a chart's cursor, on any day of its window. */
export function dayClock(iso: string): string {
  return `${weekDay.format(new Date(iso))} · ${hhmmss.format(new Date(iso))}`;
}

/** "10 Dec, 10:23": a moment in a list grouped by month, whose heading already gives the year. */
export function dayAt(iso: string | null): string {
  return iso ? `${dayMonth.format(new Date(iso))}, ${hhmm.format(new Date(iso))}` : '—';
}

/** "3 Dec": a card's day, where the year is plain from the list it sits in. */
export function dayShort(iso: string): string {
  return dayMonth.format(new Date(iso));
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

/** YYYY-MM-DD in the browser's own day, which is the one a date picker shows. */
export function day(date: Date): string {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * MINUTE_MS);
  return local.toISOString().slice(0, 10);
}

/** The two ends of a local day, as the instants a from/to query wants. */
export function dayRange(ymd: string): { from: string; to: string } {
  const begin = new Date(`${ymd}T00:00:00`);
  const end = new Date(begin);
  end.setDate(begin.getDate() + 1);
  return { from: begin.toISOString(), to: new Date(end.getTime() - 1).toISOString() };
}

/** Minutes since midnight, which is what a day timeline positions things by. */
export function minuteOfDay(iso: string): number {
  const d = new Date(iso);
  return d.getHours() * 60 + d.getMinutes();
}

const regions = new Intl.DisplayNames(LOCALE, { type: 'region' });
/** "Netherlands" for `NL`; a code Intl has no name for stays as it is. */
export const country = (code: string): string => regions.of(code) ?? code;

const monthYear = new Intl.DateTimeFormat(LOCALE, { month: 'long', year: 'numeric' });
/** The month a moment falls in, as a list's group heading: "December 2026". */
export function month(iso: string): string {
  return monthYear.format(new Date(iso));
}

/** A time of today as the clock, an earlier one with its day. */
export function stamp(iso: string): string {
  return day(new Date(iso)) === day(new Date()) ? clock(iso) : at(iso);
}

/** The ISO week a local day belongs to, Monday first, written as the report engine writes it. */
export function isoWeek(ymd: string): string {
  const thursday = new Date(Date.parse(`${ymd}T00:00:00.000Z`));
  thursday.setUTCDate(thursday.getUTCDate() + 4 - (thursday.getUTCDay() || 7));
  const first = Date.UTC(thursday.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((thursday.getTime() - first) / DAY_MS + 1) / 7);
  return `${thursday.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

const shortMonth = new Intl.DateTimeFormat(LOCALE, { month: 'short', year: 'numeric' });

/**
 * A time bucket as the report engine names it, as a chart's axis reads it: "29 Nov" for a day,
 * "Week of 23 Nov" for an ISO week (its Monday), "Nov 2026" for a month. Anything else is as given.
 */
export function bucket(value: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return dayShort(`${value}T00:00:00`);
  const week = /^(\d{4})-W(\d{2})$/.exec(value);
  if (week) {
    // The fourth of January is always in week one; its Monday starts the ISO year.
    const jan4 = new Date(Number(week[1]), 0, 4);
    const monday = new Date(jan4);
    monday.setDate(jan4.getDate() - ((jan4.getDay() + 6) % 7) + (Number(week[2]) - 1) * 7);
    return m.labels_text_week_of({ day: dayMonth.format(monday) });
  }
  if (/^\d{4}-\d{2}$/.test(value)) return shortMonth.format(new Date(`${value}-01T00:00:00`));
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
