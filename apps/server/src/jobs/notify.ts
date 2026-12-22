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
  type Measurement,
  type Post,
  toSpeed,
  UNIT_TEXT,
  writeLetter,
} from '@routly/contract';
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

function letterEvent(alert: Alert, settings: Settings, measurement: Measurement): LetterEvent {
  const ms = alert.occurredAt.getTime();
  const wall = new Date(ms + localAt(ms, settings.timezone).offset);
  const speed =
    alert.speedKmh === null
      ? '—'
      : `${Math.round(toSpeed(alert.speedKmh, measurement.speed))} ${UNIT_TEXT.speed[measurement.speed]}`;
  return {
    unit: alert.unit,
    type: alert.type,
    severity: alert.severity,
    time: wall.toISOString().replace('T', ' ').slice(0, 16),
    speed,
    link: env.consoleUrl ? `${env.consoleUrl}/events/${alert.id}` : '',
  };
}

type Cursor = 'upTo' | 'criticalUpTo';

/// The cards each reader's cursor already covers, by the cursor's key. A batch stamped before it
/// commits can become visible behind a cursor a faster batch moved forward, so a card inside the
/// overlap that is not in the set was never covered. A reader met for the first time in this
/// process has every card up to the cursor covered, which is what the cursor says.
const covered = new Map<string, Map<string, number>>();

function unseen(reader: Reader, cursor: Cursor, all: Alert[]): Alert[] {
  const upTo = reader[cursor];
  if (!upTo) return all;
  const key = `${reader.id}|${cursor}`;
  let ids = covered.get(key);
  if (!ids) {
    ids = new Map(
      all.filter((one) => one.ingestedAt <= upTo).map((one) => [one.id, one.ingestedAt.getTime()]),
    );
    covered.set(key, ids);
  }
  const known = ids;
  const reach = upTo.getTime() - limits.alerts.overlap;
  return all.filter(
    (one) => one.ingestedAt > upTo || (one.ingestedAt.getTime() > reach && !known.has(one.id)),
  );
}

function cover(reader: Reader, cursor: Cursor, done: Alert[]): void {
  const key = `${reader.id}|${cursor}`;
  const ids = covered.get(key) ?? new Map<string, number>();
  const top = done.reduce((high, one) => Math.max(high, one.ingestedAt.getTime()), 0);
  for (const one of done) ids.set(one.id, one.ingestedAt.getTime());
  for (const [id, at] of ids) if (at < top - 2 * limits.alerts.overlap) ids.delete(id);
  covered.set(key, ids);
}

const newest = (alerts: Alert[], fallback: Date): Date =>
  new Date(
    alerts.reduce((top, one) => Math.max(top, one.ingestedAt.getTime()), fallback.getTime()),
  );

async function send(reader: Reader, alerts: Alert[], settings: Settings): Promise<boolean> {
  const letter = writeLetter(
    settings.letters,
    settings.fleetName,
    alerts.map((one) => letterEvent(one, settings, reader.measurement)),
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
  /// The read may reach back for someone further behind; a person never written to starts fresh.
  const fresh = now.getTime() - limits.alerts.fresh;
  const seen = reader.upTo
    ? unseen(reader, 'upTo', all)
    : all.filter((one) => one.ingestedAt.getTime() > fresh);
  const wanted = seen.filter((one) => hears(reader.wants, one, now));
  if (isQuiet(reader.wants.quiet, now)) {
    const unsent = new Set(unseen(reader, 'criticalUpTo', all).map((one) => one.id));
    const loud = wanted.filter(
      (one) => breaksQuiet(reader.wants, one.severity) && unsent.has(one.id),
    );
    if (loud.length === 0 || !(await send(reader, loud, settings))) return 0;
    await markCriticalRead(reader.id, newest(loud, reader.criticalUpTo ?? new Date(0)));
    cover(reader, 'criticalUpTo', loud);
    return loud.length;
  }
  const unsent = new Set(unseen(reader, 'criticalUpTo', all).map((one) => one.id));
  const mine = wanted.filter((one) => levelOf(one.severity) !== 'critical' || unsent.has(one.id));
  if (seen.length === 0) return 0;
  if (mine.length > 0 && !(await send(reader, mine, settings))) return 0;
  await markRead(reader.id, newest(seen, reader.upTo ?? new Date(0)));
  cover(reader, 'upTo', seen);
  return mine.length;
}

/** Returns how many cards the letters covered, and zero when there was nothing or nobody. */
export async function notifyOnce(now = new Date(), posts: Post[] = ['digest', 'urgent']) {
  if (!mailConfigured()) return 0;
  const readers = await alertRecipients(posts);
  if (readers.length === 0) return 0;
  /// Read once from the furthest-behind cursor; a person who was never written to reads from the
  /// fresh window, so they never pull the read later than someone with a cursor.
  const fresh = now.getTime() - limits.alerts.fresh;
  const oldest = Math.min(...readers.map((one) => one.upTo?.getTime() ?? fresh));
  const all = await alertsSince(new Date(oldest), now, limits.alerts.overlap);
  if (all.length === 0) return 0;
  const settings = await readSettings();
  let sent = 0;
  for (const reader of readers) sent += await deliverTo(reader, all, settings, now);
  return sent;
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
