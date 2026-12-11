// What a person hears and when, decided from their own settings. No zod in here: the console
// answers these before it has parsed anything, and the server sweeps with the same code.

import type { Mute, Notifying, QuietHours } from '../notifying.js';
import { levelOf } from './alerting.js';

/**
 * What the post does for one person. `digest` is the sweep's letter, one per pass about everything
 * that came in; `urgent` is a letter the moment an alarm lands, and replaces the digest rather than
 * adding to it — two letters about one alarm is the noise this screen exists to stop.
 */
export const POSTS = ['off', 'digest', 'urgent'] as const;
export type Post = (typeof POSTS)[number];

/**
 * What somebody who has never opened the screen gets: the letter the install already sent them,
 * and a notification in the browser they are looking at. Nothing is asked of them to keep today's
 * behaviour.
 */
export const PLAIN_NOTIFYING: Notifying = {
  desktop: true,
  mail: 'digest',
  atLeast: 0,
  types: [],
  groups: [],
  quiet: null,
  mutes: [],
};

/// A stored row written before a field existed reads as that field's plain value.
export const notifyingOf = (stored: Partial<Notifying> | null | undefined): Notifying => ({
  ...PLAIN_NOTIFYING,
  ...stored,
});

/** What the filters need to know about one alarm. */
export interface Heard {
  type: string;
  severity: number;
  unitId: string | null;
  /// The unit groups its unit is in.
  groups: string[];
}

const live = (one: Mute, now: Date): boolean =>
  one.until === null || Date.parse(one.until) > now.getTime();

export const isMuted = (mutes: Mute[], alarm: Heard, now: Date): boolean =>
  mutes.some(
    (one) =>
      live(one, now) &&
      (one.unitId === null || one.unitId === alarm.unitId) &&
      (one.type === null || one.type === alarm.type),
  );

/// The mutes still in force; an ended one is dropped whenever the set is written.
export const liveMutes = (mutes: Mute[], now: Date): Mute[] =>
  mutes.filter((one) => live(one, now));

/**
 * Whether this person wants this alarm at all, quiet hours aside: those decide when, not whether,
 * and a letter and a notification hold them differently.
 */
export function hears(wants: Notifying, alarm: Heard, now: Date): boolean {
  if (alarm.severity < wants.atLeast) return false;
  if (wants.types.length > 0 && !wants.types.includes(alarm.type)) return false;
  if (wants.groups.length > 0 && !alarm.groups.some((id) => wants.groups.includes(id))) {
    return false;
  }
  return !isMuted(wants.mutes, alarm, now);
}

const minutes = (clockTime: string): number => {
  const [hours = 0, mins = 0] = clockTime.split(':').map(Number);
  return hours * 60 + mins;
};

/// The minute of the day `now` is in `zone`, or null for a zone this runtime does not know.
function minuteIn(now: Date, zone: string): number | null {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: zone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(now);
    const part = (kind: string) => Number(parts.find((one) => one.type === kind)?.value ?? 0);
    return part('hour') * 60 + part('minute');
  } catch {
    return null;
  }
}

export function isQuiet(quiet: QuietHours | null, now: Date): boolean {
  if (!quiet) return false;
  const at = minuteIn(now, quiet.zone);
  const from = minutes(quiet.from);
  const to = minutes(quiet.to);
  if (at === null || from === to) return false;
  return from < to ? at >= from && at < to : at >= from || at < to;
}

/// An alarm quiet hours let through for this person.
export const breaksQuiet = (wants: Notifying, severity: number): boolean =>
  Boolean(wants.quiet?.letCritical) && levelOf(severity) === 'critical';
