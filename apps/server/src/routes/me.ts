// Who is signed in, as the contract's `Me`, and the last step of every sign-in: the cookie and that
// answer.

import {
  type Appearance,
  appearance,
  measurementOf,
  notifyingOf,
  PLAIN_APPEARANCE,
  zoneNamed,
} from '@routly/contract';
import type { Context } from 'hono';
import { setCookie } from 'hono/cookie';
import { COOKIE } from '../auth/session.js';
import { env } from '../config/env.js';
import { limits } from '../config/limits.js';
import { DAY_MS, MINUTE_MS } from '../config/time.js';
import type { User } from '../db/schema.js';
import { markSeen } from '../domain/people/index.js';
import { callerIp, writeAudit } from '../infra/audit.js';
import { mailsLinks, type Vars } from './kit.js';
import { readerZones } from './readerZone.js';

/// Who is signed in, as the contract's `Me`. Sign-in and `/me` answer the same shape, so they
/// shape it in the same place.
/// A look saved before a field existed reads that field as it shipped, and a field since dropped is
/// left behind: the answer is strict, so one stale key would fail it.
const lookOf = (saved: Record<string, unknown>): Appearance =>
  Object.fromEntries(
    Object.entries(PLAIN_APPEARANCE).map(([key, plain]) => {
      const got = appearance.shape[key as keyof Appearance].safeParse(saved[key]);
      return [key, got.success ? got.data : plain];
    }),
  ) as Appearance;

export const asMe = async (c: Context<Vars>, row: User) => ({
  id: row.id,
  email: row.email,
  name: row.name,
  firstName: row.firstName,
  lastName: row.lastName,
  role: row.role,
  twoFactor: row.totpSecret !== null,
  appearance: row.appearance ? lookOf(row.appearance) : null,
  measurement: measurementOf(row.measurement),
  notifying: row.notifying ? notifyingOf(row.notifying) : null,
  ...(await readerZones(c, row.timezone)),
  timezone: zoneNamed(row.timezone),
  limits: {
    shareDefaultDays: limits.shares.defaultDays,
    shareMostDays: limits.shares.mostDays,
    pullLongestMinutes: limits.footage.longestPull / MINUTE_MS,
    recordingLongestMinutes: limits.recording.longest / MINUTE_MS,
    cardWatchMinutes: limits.footage.watchFromCard / MINUTE_MS,
    liveTilesMost: limits.console.mostTiles,
    unitSpanDays: Math.min(limits.trips.longestWindow, limits.sensors.longestWindow) / DAY_MS,
    mediaPageMost: limits.pages.media.most,
    mailsLinks: mailsLinks(),
  },
});

/// Hands the browser the session just opened, and answers who it is for. The sign-in row is written
/// before the cookie is set, so a log that cannot be written never looks like a sign-in that worked.
export async function letIn(
  c: Context<Vars>,
  row: User,
  { token, expiresAt }: { token: string; expiresAt: Date },
) {
  await writeAudit({
    actorId: row.id,
    actorName: row.name,
    action: 'auth.sign-in',
    ip: callerIp(c),
  });
  setCookie(c, COOKIE, token, {
    path: '/',
    httpOnly: true,
    sameSite: 'Lax',
    secure: env.secureCookie,
    expires: expiresAt,
  });
  await markSeen(row.id);
  return asMe(c, row);
}
