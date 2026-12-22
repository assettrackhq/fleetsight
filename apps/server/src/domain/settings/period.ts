// The `from` and `to` of a log's filter, read as instants.

import { dayOf, daySpan } from '../../reports/day.js';
import { installZone } from './settings.js';

/// The first and last millisecond of years 0001 and 9999: well inside what a timestamp column holds,
/// and past anything a row was written at.
const FIRST_STORED = -62_135_596_800_000;
const LAST_STORED = 253_402_300_799_999;

/**
 * Days in the install's zone, `to` included; a full timestamp is the instant it names; anything else
 * is no bound. `to` comes back exclusive.
 */
export async function periodOf(from: string | undefined, to: string | undefined) {
  const zone = await installZone();
  const bound = (raw: string | undefined, end: boolean): Date | null => {
    if (!raw) return null;
    const day = dayOf(raw);
    if (day) {
      const span = daySpan(day.day, zone);
      return new Date(end ? span.end : span.start);
    }
    // The end is exclusive: an instant's end is the millisecond after it. A bound past the years
    // Postgres stores is held to the edge of them.
    const ms = Date.parse(raw) + (end ? 1 : 0);
    return Number.isNaN(ms) ? null : new Date(Math.min(Math.max(ms, FIRST_STORED), LAST_STORED));
  };
  return { from: bound(from, false), to: bound(to, true) };
}
