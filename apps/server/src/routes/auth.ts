// Sign in, sign out, who am I, change my password, a forgotten one, and the second step at the door.

import {
  type Appearance,
  appearance,
  measurementOf,
  notifyingOf,
  PASSWORD_MIN,
  PLAIN_APPEARANCE,
  profileBody,
} from '@routly/contract';
import { type Context, Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { useReset } from '../access/reset.js';
import {
  checkSecondStep,
  confirmTwoFactor,
  spendAuthenticatorCode,
  startTwoFactor,
  stopTwoFactor,
} from '../access/twofactor.js';
import { checkPassword, hashPassword, randomPassword } from '../auth/password.js';
import { COOKIE, endOtherSessions, endSession, startSession } from '../auth/session.js';
import { env } from '../config/env.js';
import { limits } from '../config/limits.js';
import { DAY_MS, MINUTE_MS } from '../config/time.js';
import type { User } from '../db/schema.js';
import { atomically } from '../domain/core/index.js';
import {
  markSeen,
  personByEmail,
  setAppearance,
  setMeasurement,
  setNotifying,
  setPasswordHash,
  setProfile,
} from '../domain/people/index.js';
import { callerIp, writeAudit } from '../infra/audit.js';
import { failed } from '../infra/log.js';
import { mailConfigured } from '../infra/mail.js';
import { clearFailures, noteFailure } from '../infra/throttle.js';
import { asPerson, audited, bodyOf, oneTry, signedIn, textOf, type Vars } from './kit.js';
import { readerZones } from './readerZone.js';
import { sendResetLetter } from './resetLetter.js';

export const auth = new Hono<Vars>();

/// What an unknown address is compared against, made once at start: the comparison has to happen
/// so the time an answer takes does not say whether the address exists, and hashing a throwaway
/// password on every miss would make a miss cost twice what a hit does.
const NO_SUCH_PERSON = await hashPassword(randomPassword());

/// Proof that the person at the keyboard owns the account, and not just its open session: the
/// password, or a code from the authenticator that is already on.
const proved = async (me: User, body: { password?: unknown; code?: unknown }): Promise<boolean> => {
  const password = textOf(body.password);
  const code = textOf(body.code);
  return (
    (!!password && (await checkPassword(password, me.passwordHash))) ||
    (!!code && (await spendAuthenticatorCode(me, code)))
  );
};

/// Every call that asks a signed-in person to type the password or a code again shares one count
/// per person: a borrowed session guessing at one of them is guessing at all of them.
async function reproved(
  c: Context<Vars>,
  me: User,
  check: () => Promise<boolean>,
  refusal: string,
  work: () => Promise<Response>,
) {
  const key = `proof:${me.id}`;
  return oneTry(c, key, async () => {
    if (!(await check())) {
      await noteFailure(key);
      return c.json({ error: refusal }, 401);
    }
    await clearFailures(key);
    return work();
  });
}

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

const asMe = async (c: Context<Vars>, row: User) => ({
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
  ...(await readerZones(c)),
  limits: {
    shareDefaultDays: limits.shares.defaultDays,
    shareMostDays: limits.shares.mostDays,
    pullLongestMinutes: limits.footage.longestPull / MINUTE_MS,
    recordingLongestMinutes: limits.recording.longest / MINUTE_MS,
    cardWatchMinutes: limits.footage.watchFromCard / MINUTE_MS,
    liveTilesMost: limits.console.mostTiles,
    unitSpanDays: Math.min(limits.trips.longestWindow, limits.sensors.longestWindow) / DAY_MS,
    mediaPageMost: limits.pages.media.most,
  },
});

auth.post('/sign-in', async (c) => {
  const raw = await bodyOf<{ email?: unknown; password?: unknown; code?: unknown }>(c);
  const body = { password: textOf(raw.password), code: textOf(raw.code) };
  const email = textOf(raw.email).trim().toLowerCase();

  // Counted on the account and not on the caller's address: the address in a header is whatever a
  // caller writes there, and a guesser that rotates it would otherwise cost nothing.
  const tries = `sign-in:${email}`;
  // One try per account at a time, so the count is still true when this one adds to it.
  return oneTry(c, tries, () => signIn(c, email, body, tries));
});

async function signIn(
  c: Context<Vars>,
  email: string,
  body: { password: string; code: string },
  tries: string,
) {
  const found = email ? await personByEmail(email) : undefined;

  // The same answer whether the address is unknown or the password is wrong, and the hash is
  // still computed either way so the timing does not say which it was.
  const ok = await checkPassword(body.password, found?.passwordHash ?? NO_SUCH_PERSON);
  if (!found || !ok) {
    await noteFailure(tries);
    return c.json({ error: 'wrong email or password' }, 401);
  }

  // Inside the person's organisation from here: a spent backup code is struck off their row.
  return asPerson(found.id, async () => {
    // The password was right, so saying that a code is wanted gives nothing away: there is no
    // cookie yet, and the answer is the same shape whether the code is missing or wrong.
    if (found.totpSecret) {
      if (!body.code) return c.json({ twoFactor: true });
      if (!(await checkSecondStep(found, body.code))) {
        await noteFailure(tries);
        return c.json({ error: 'wrong code' }, 401);
      }
    }
    await clearFailures(tries);

    const { token, expiresAt } = await startSession(found.id);
    setCookie(c, COOKIE, token, {
      path: '/',
      httpOnly: true,
      sameSite: 'Lax',
      secure: env.secureCookie,
      expires: expiresAt,
    });
    await markSeen(found.id);
    return c.json(await asMe(c, found));
  });
}

auth.post('/sign-out', async (c) => {
  await endSession(getCookie(c, COOKIE));
  deleteCookie(c, COOKIE, { path: '/' });
  return c.json({ ok: true });
});

auth.get('/me', signedIn, async (c) => {
  const acting = c.get('actingFor');
  return c.json({ ...(await asMe(c, c.get('user')!)), ...(acting ? { actingFor: acting } : {}) });
});

/// Their own name, in two parts; nobody else's, so it needs no right.
auth.put('/profile', signedIn, async (c) => {
  const me = c.get('user')!;
  const body = profileBody.safeParse(await bodyOf(c));
  if (!body.success)
    return c.json({ error: 'a first and a last name, up to 100 characters each' }, 400);
  const saved = await setProfile(me.id, body.data.firstName, body.data.lastName);
  await audited(c, 'users.update', me.id, { fields: ['firstName', 'lastName'] });
  return c.json(await asMe(c, saved));
});

/// A look is kept for the person, not for the install: it needs no right, and the console applies
/// it from this browser first and sends it here afterwards.
auth.put('/appearance', signedIn, async (c) => {
  const me = c.get('user')!;
  const saved = await setAppearance(me.id, await bodyOf<Record<string, unknown>>(c));
  if ('refused' in saved) return c.json({ error: 'not a look this console knows' }, 400);
  return c.json({ ok: true });
});

/// The units a person reads in, beside the look and needing no right for the same reason.
auth.put('/measurement', signedIn, async (c) => {
  const me = c.get('user')!;
  const saved = await setMeasurement(me.id, await bodyOf<Record<string, unknown>>(c));
  if ('refused' in saved) return c.json({ error: 'not a set of units this install knows' }, 400);
  return c.json({ ok: true });
});

/// Beside the look, and needing no right for the same reason: nobody else decides where a person's
/// own alarms reach them.
auth.put('/notifying', signedIn, async (c) => {
  const me = c.get('user')!;
  const saved = await setNotifying(me.id, await bodyOf<Record<string, unknown>>(c));
  if ('error' in saved) return c.json({ error: saved.error }, 400);
  return c.json({ ok: true });
});

auth.post('/password', signedIn, async (c) => {
  const me = c.get('user');
  if (!me) return c.json({ error: 'sign in' }, 401);
  const raw = await bodyOf<{ current?: unknown; next?: unknown }>(c);
  const body = { current: textOf(raw.current), next: textOf(raw.next) };
  return reproved(
    c,
    me,
    () => checkPassword(body.current, me.passwordHash),
    'wrong password',
    async () => {
      if (body.next.length < PASSWORD_MIN) {
        return c.json({ error: `at least ${PASSWORD_MIN} characters` }, 400);
      }

      const passwordHash = await hashPassword(body.next);
      // A password is changed because somebody else may hold it, so every session but this one goes
      // with it, in the same transaction: a cookie taken before the change would otherwise outlive
      // it by a month.
      await atomically(async () => {
        await setPasswordHash(me.id, passwordHash);
        const dropped = await endOtherSessions(me.id, getCookie(c, COOKIE));
        await audited(c, 'users.password', me.id, { sessionsEnded: dropped });
      });
      return c.json({ ok: true });
    },
  );
});

/**
 * The link's origin is FS_CONSOLE_URL and never the request's Host: a stranger chooses the Host, and
 * a letter pointing at their own server would carry a live token to it. Without that setting, or
 * without mail, there is no letter to send, and the console says to ask an owner.
 */
auth.post('/forgot', async (c) => {
  if (!mailConfigured() || !env.consoleUrl) {
    return c.json(
      { error: 'this install sends no mail — ask an owner to set a new password' },
      503,
    );
  }
  const email = textOf((await bodyOf<{ email?: unknown }>(c)).email)
    .trim()
    .toLowerCase();
  // Answered before anything account-specific happens: the lookup, the token and the letter cost
  // more for an address that signs in, and any of that waited for would say so.
  // The relay's own bucket per address is what stops this being used to flood a mailbox.
  void sendResetLetter(email).catch((err) => failed('reset letter failed', err));
  return c.json({ ok: true });
});

auth.post('/reset', async (c) => {
  const body = await bodyOf<{ token?: unknown; password?: unknown }>(c);
  const done = await useReset(textOf(body.token), textOf(body.password));
  if (!done.ok) return c.json({ error: done.why }, 400);
  await asPerson(done.userId, () =>
    writeAudit({
      actorId: done.userId,
      actorName: done.name,
      action: 'users.password.reset',
      target: done.userId,
      ip: callerIp(c),
    }),
  );
  return c.json({ ok: true });
});

/**
 * Two-step verification, in three calls: the secret to type in, the code that proves it was typed
 * in, and the way back out. Nobody but the person signed in can change their own second step.
 */
auth.post('/2fa/start', signedIn, async (c) => {
  const me = c.get('user');
  if (!me) return c.json({ error: 'sign in' }, 401);
  if (me.totpSecret) return c.json({ error: 'two-step is already on' }, 409);
  const body = await bodyOf<{ password?: unknown }>(c);
  return reproved(
    c,
    me,
    () => proved(me, body),
    'type your password first',
    async () => c.json(await startTwoFactor(me)),
  );
});

auth.post('/2fa/confirm', signedIn, async (c) => {
  const me = c.get('user');
  if (!me) return c.json({ error: 'sign in' }, 401);
  const body = await bodyOf<{ code?: unknown }>(c);
  const done = await confirmTwoFactor(me.id, textOf(body.code));
  // One answer for a code that is wrong and for a setup that was left too long: both mean start again.
  if (!done) return c.json({ error: 'that code does not match — start again' }, 400);
  await writeAudit({
    actorId: me.id,
    actorName: me.name,
    action: 'users.twofactor.on',
    target: me.id,
    ip: callerIp(c),
  });
  return c.json(done);
});

auth.post('/2fa/off', signedIn, async (c) => {
  const me = c.get('user');
  if (!me) return c.json({ error: 'sign in' }, 401);
  // The session alone is not enough: the second step exists against a borrowed session, so a
  // borrowed session must not be able to take it away.
  const body = await bodyOf<{ password?: unknown; code?: unknown }>(c);
  return reproved(
    c,
    me,
    () => proved(me, body),
    'type your password or a code from the app first',
    async () => {
      await stopTwoFactor(me.id);
      await writeAudit({
        actorId: me.id,
        actorName: me.name,
        action: 'users.twofactor.off',
        target: me.id,
        ip: callerIp(c),
      });
      return c.json({ ok: true });
    },
  );
});
