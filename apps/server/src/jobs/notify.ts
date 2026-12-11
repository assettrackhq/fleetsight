// The post. Each person gets one letter about what landed since the last one they were sent, in the
// templates the install wrote: the sweep writes to whoever asked for a digest, an alarm writes at
// once to whoever asked for urgent. Off entirely until a relay is configured, because the card on
// Events is the install's first answer and this is only the second.

import {
  breaksQuiet,
  hears,
  isQuiet,
  type LetterEvent,
  levelOf,
  type Post,
  writeLetter,
} from '@fleetsight-core/contract';
import { env } from '../config/env.js';
import { limits } from '../config/limits.js';
import { currentOrg } from '../db/org.js';
import {
  type Alert,
  alertRecipients,
  alertsSince,
  markCriticalRead,
  markRead,
  type Reader,
} from '../domain/events/index.js';
import { brandOf, envelope, readSettings, type Settings } from '../domain/settings/index.js';
import { failed, log } from '../infra/log.js';
import { mailConfigured, sendMail } from '../infra/mail.js';
import type { Job } from '../ports/index.js';
import { localAt } from '../reports/day.js';

const KM_PER_MILE = 1.609344;

function letterEvent(alert: Alert, settings: Settings): LetterEvent {
  const ms = alert.occurredAt.getTime();
  const wall = new Date(ms + localAt(ms, settings.timezone).offset);
  const speed =
    alert.speedKmh === null
      ? '—'
      : settings.distance === 'mi'
        ? `${Math.round(alert.speedKmh / KM_PER_MILE)} mph`
        : `${Math.round(alert.speedKmh)} km/h`;
  return {
    unit: alert.unit,
    type: alert.type,
    severity: alert.severity,
    time: wall.toISOString().replace('T', ' ').slice(0, 16),
    speed,
    link: env.consoleUrl ? `${env.consoleUrl}/events/${alert.id}` : '',
  };
}

const newest = (alerts: Alert[], fallback: Date): Date =>
  new Date(
    alerts.reduce((top, one) => Math.max(top, one.ingestedAt.getTime()), fallback.getTime()),
  );

async function send(reader: Reader, alerts: Alert[], settings: Settings): Promise<boolean> {
  const letter = writeLetter(
    settings.letters,
    settings.fleetName,
    alerts.map((one) => letterEvent(one, settings)),
    limits.alerts.batch,
    brandOf(settings),
    env.consoleUrl ? `${env.consoleUrl}/events` : '',
  );
  /// A kind the install switched off is handled, not failed: the cursor moves past it.
  if (!letter.enabled) return true;
  const { subject, text, html } = letter;
  return sendMail({ to: [reader.email], subject, text, html, ...envelope(settings.letters) });
}

/**
 * One person's pass. In quiet hours only a critical alarm they let through is sent, and their
 * cursor stays where it was, so the rest goes out as one letter when the hours end. A card already
 * sent through the quiet is left out of that letter.
 */
async function deliverTo(reader: Reader, all: Alert[], settings: Settings, now: Date) {
  const seen = all.filter((one) => !reader.upTo || one.ingestedAt > reader.upTo);
  const wanted = seen.filter((one) => hears(reader.wants, one, now));
  if (isQuiet(reader.wants.quiet, now)) {
    const loud = wanted.filter(
      (one) =>
        breaksQuiet(reader.wants, one.severity) &&
        (!reader.criticalUpTo || one.ingestedAt > reader.criticalUpTo),
    );
    if (loud.length === 0 || !(await send(reader, loud, settings))) return 0;
    await markCriticalRead(reader.id, newest(loud, reader.criticalUpTo ?? new Date(0)));
    return loud.length;
  }
  const mine = wanted.filter(
    (one) =>
      !reader.criticalUpTo ||
      one.ingestedAt > reader.criticalUpTo ||
      levelOf(one.severity) !== 'critical',
  );
  if (seen.length === 0) return 0;
  if (mine.length > 0 && !(await send(reader, mine, settings))) return 0;
  await markRead(reader.id, newest(seen, reader.upTo ?? new Date(0)));
  return mine.length;
}

/** Returns how many cards the letters covered, and zero when there was nothing or nobody. */
export async function notifyOnce(now = new Date(), posts: Post[] = ['digest', 'urgent']) {
  if (!mailConfigured()) return 0;
  const readers = await alertRecipients(posts);
  if (readers.length === 0) return 0;
  /// Read once from the furthest-behind cursor; a person who was never written to reads as zero.
  const oldest = Math.min(...readers.map((one) => one.upTo?.getTime() ?? 0));
  const all = await alertsSince(oldest ? new Date(oldest) : null, now);
  if (all.length === 0) return 0;
  const settings = await readSettings();
  let covered = 0;
  for (const reader of readers) covered += await deliverTo(reader, all, settings, now);
  return covered;
}

/// One pass at a time in each organisation: an alarm that lands while a pass is writing asks for
/// another, and the two never read the same cursor and write the same letter twice.
const passes = new Map<string, { running: Promise<void>; again: Post[] | null }>();

/** Writes the caller's organisation's letters. */
export function deliver(posts: Post[], now?: () => Date): Promise<void> {
  const org = currentOrg();
  const busy = passes.get(org);
  if (busy) {
    busy.again = [...new Set([...(busy.again ?? []), ...posts])];
    return busy.running;
  }
  const pass: { running: Promise<void>; again: Post[] | null } = {
    running: Promise.resolve(),
    again: null,
  };
  passes.set(org, pass);
  pass.running = (async () => {
    let next: Post[] | null = posts;
    while (next) {
      pass.again = null;
      const count = await notifyOnce(now?.() ?? new Date(), next).catch((err: unknown) => {
        failed('alerts failed', err);
        return 0;
      });
      if (count) log.info({ count }, 'alerts mailed');
      next = pass.again;
    }
  })().finally(() => {
    passes.delete(org);
  });
  return pass.running;
}

export const alertJob: Job = {
  name: 'alerts',
  every: limits.alerts.sweepEvery,
  run: () => deliver(['digest', 'urgent']),
};
