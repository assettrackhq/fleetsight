// A passage question is immutable while it is read. Draft edits belong to the next question.
import { dayOf, instantAt } from '@/lib/format';

export interface Place {
  isTown: boolean;
  lat: number | null;
  lon: number | null;
}
export interface FindDraft {
  place: string;
  coordinates: string;
  radius: string;
  day: string;
  hour: string;
  before: number;
  after: number;
}
export interface FindQuestion {
  lat: number;
  lon: number;
  radiusM: number;
  from: string;
  to: string;
  units?: string;
}
export interface PassageQuery {
  lat: string;
  lon: string;
  radiusM: string;
  from: string;
  to: string;
  units?: string;
}

export const RADIUS_MINUTES = [5, 10, 15, 30, 60, 120, 240] as const;
export const RADIUS_INPUTS = [50, 100, 250, 500, 1000, 2000, 5000] as const;
export const DEFAULT_DRAFT: FindDraft = {
  place: '',
  coordinates: '',
  radius: '500',
  day: '',
  hour: '07',
  before: 30,
  after: 30,
};

/** Decimal coordinates only. A town is resolved by its explicit action, never silently guessed. */
export function parseCoordinates(raw: string): { lat: number; lon: number } | null {
  const match = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/.exec(raw);
  if (!match) return null;
  const lat = Number(match[1]);
  const lon = Number(match[2]);
  return lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180 ? { lat, lon } : null;
}

/** All three forms share the one typed contract request. */
export function passageQuery(
  question: FindQuestion | null,
): { path: '/v1/passes'; query: PassageQuery } | null {
  if (!question) return null;
  return {
    path: '/v1/passes',
    query: {
      lat: String(question.lat),
      lon: String(question.lon),
      radiusM: String(question.radiusM),
      from: question.from,
      to: question.to,
      ...(question.units ? { units: question.units } : {}),
    },
  };
}

/** The same shared wall-clock arithmetic is used for midnight, overlapping and skipped hours. */
export function passageWindow(
  day: string,
  hour: number,
  before: number,
  after: number,
  zone?: string,
): { from: string; to: string } {
  const middle = instantAt(day, String(hour).padStart(2, '0'), zone);
  return {
    from: new Date(middle - before * 60_000).toISOString(),
    to: new Date(middle + after * 60_000).toISOString(),
  };
}

export function makeQuestion(
  draft: FindDraft,
  place: Place,
  selected: readonly string[],
  zone?: string,
): FindQuestion | string {
  const explicit = parseCoordinates(draft.coordinates);
  const center = place.isTown ? place : explicit;
  if (center?.lat === null || center?.lon === null || center === null) {
    return place.isTown
      ? 'Find this town first, or enter its coordinates.'
      : 'Enter coordinates as latitude, longitude.';
  }
  const radiusM = Number(draft.radius);
  if (!RADIUS_INPUTS.includes(radiusM as (typeof RADIUS_INPUTS)[number]))
    return 'Choose a radius from the available distances.';
  if (!/^\d{1,2}$/.test(draft.hour) || Number(draft.hour) > 23)
    return 'Choose a whole local hour from 0 to 23.';
  if (
    !RADIUS_MINUTES.includes(draft.before as (typeof RADIUS_MINUTES)[number]) ||
    !RADIUS_MINUTES.includes(draft.after as (typeof RADIUS_MINUTES)[number])
  )
    return 'Choose a spread of at most four hours.';
  const day = draft.day || dayOf(new Date(), zone);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || dayOf(new Date(`${day}T12:00:00Z`), 'UTC') !== day)
    return 'Enter a real day as YYYY-MM-DD.';
  return {
    lat: center.lat,
    lon: center.lon,
    radiusM,
    units: selected.length ? [...new Set(selected)].sort().join(',') : undefined,
    ...passageWindow(day, Number(draft.hour), draft.before, draft.after, zone),
  };
}
