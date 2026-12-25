// Sign in, sign out, who am I, change my password, a forgotten one, and the second step at the door.

import { PASSWORD_MIN, personalTimezone, profileBody } from '@routly/contract';
import { type Context, Hono } from 'hono';
import { deleteCookie, getCookie } from 'hono/cookie';
import { useReset } from '../access/reset.js';
import {
  checkSecondStep,
  confirmTwoFactor,
  startTwoFactor,
  stopTwoFactor,
} from '../access/twofactor.js';
import { checkPassword, hashPassword, randomPassword } from '../auth/password.js';
import {
  COOKIE,
  endOtherSessions,
  endSession,
  readSession,
  startSession,
} from '../auth/session.js';
import { limits } from '../config/limits.js';
import { withOrg } from '../db/org.js';
import {
  personByEmail,
  setAppearance,
  setMeasurement,
  setNotifying,
  setPasswordHash,
  setProfile,
  setTimezone,
  whileUnchanged,
} from '../domain/people/index.js';
import { callerIp, writeAudit } from '../infra/audit.js';
import { inBackground } from '../infra/background.js';
import { failed } from '../infra/log.js';
import { clearFailures, noteFailure, roomWait } from '../infra/throttle.js';
import {
  asPerson,
  audited,
  bodyOf,
  CHANGED,
  mailsLinks,
  oneTry,
  reproved,
  signedIn,
  textOf,
  type Vars,
} from './kit.js';
import { asMe, letIn } from './me.js';
import { proved } from './proof.js';
import { sendResetLetter } from './resetLetter.js';

export const auth = new Hono<Vars>();

/// What an unknown address is compared against, made once at start: the comparison has to happen
/// so the time an answer takes does not say whether the address exists, and hashing a throwaway
/// password on every miss would make a miss cost twice what a hit does.
const NO_SUCH_PERSON = await hashPassword(randomPassword());

auth.post('/sign-in', async (c) => {
  const raw = await bodyOf<{ email?: unknown; password?: unknown; code?: unknown }>(c);
  const body = { password: textOf(raw.password), code: textOf(raw.code) };
  const email = textOf(raw.email).trim().toLowerCase();

  // Every made-up email still costs a full scrypt comparison. Bound that work by caller as well as
  // by account; without this, rotating through email addresses never reaches any account's wait.
  const from = callerIp(c) || 'anonymous';
  const wait = await roomWait(
    `sign-in-ip:${from}`,
    limits.access.signInStarts,
    limits.access.signInStartWindow,
  );
  if (wait > 0) {
    return c.json({ error: 'too many tries — wait a moment and try again' }, 429, {
      'retry-after': String(wait),
    });
  }

  // Counted on the account too: the address in a header is whatever a caller writes there unless a
  // trusted proxy has replaced it, and a guesser that rotates it would otherwise cost nothing.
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

    const opened = await whileUnchanged(found, () => startSession(found.id));
    if (opened === 'stale') return c.json({ error: CHANGED }, 401);
    return c.json(await letIn(c, found, opened));
  });
}

auth.post('/sign-out', async (c) => {
  const token = getCookie(c, COOKIE);
  const opened = await readSession(token);
  if (opened) {
    // A preset null leaves the request outside every organisation, so the cookie's own
    // organisation is what the revocation and its audit row belong to.
    await withOrg(opened.org, async () => {
      await endSession(token);
      await writeAudit({
        actorId: opened.user.id,
        actorName: opened.user.name,
        action: 'auth.sign-out',
        ip: callerIp(c),
      });
    });
  } else {
    await endSession(token);
  }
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
  await audited(c, 'users.appearance', me.id);
  return c.json({ ok: true });
});

/// The units a person reads in, beside the look and needing no right for the same reason.
auth.put('/measurement', signedIn, async (c) => {
  const me = c.get('user')!;
  const saved = await setMeasurement(me.id, await bodyOf<Record<string, unknown>>(c));
  if ('refused' in saved) return c.json({ error: 'not a set of units this install knows' }, 400);
  await audited(c, 'users.measurement', me.id);
  return c.json({ ok: true });
});

/// A valid personal zone overrides only this person's reads. Unlike a running job or MCP, it is
/// not a security or organization-wide act, so it leaves no audit row.
auth.put('/timezone', signedIn, async (c) => {
  const me = c.get('user')!;
  const body = personalTimezone.safeParse(await bodyOf(c));
  if (!body.success) return c.json({ error: 'a valid IANA time zone, or null' }, 400);
  if (!(await setTimezone(me.id, body.data))) return c.json({ error: CHANGED }, 401);
  return c.json({ ok: true });
});

/// Beside the look, and needing no right for the same reason: nobody else decides where a person's
/// own alarms reach them.
auth.put('/notifying', signedIn, async (c) => {
  const me = c.get('user')!;
  const saved = await setNotifying(me.id, await bodyOf<Record<string, unknown>>(c));
  if ('error' in saved) return c.json({ error: saved.error }, 400);
  await audited(c, 'users.notifying', me.id);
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
      const saved = await whileUnchanged(me, async () => {
        await setPasswordHash(me.id, passwordHash);
        const dropped = await endOtherSessions(me.id, getCookie(c, COOKIE));
        await audited(c, 'users.password', me.id, { sessionsEnded: dropped });
      });
      if (saved === 'stale') return c.json({ error: CHANGED }, 409);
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
  if (!mailsLinks()) {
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
  inBackground(sendResetLetter(email), (err) => failed('reset letter failed', err));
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
  const done = await whileUnchanged(me, () => confirmTwoFactor(me.id, textOf(body.code)));
  if (done === 'stale') return c.json({ error: CHANGED }, 409);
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
      const off = await whileUnchanged(me, () => stopTwoFactor(me.id));
      if (off === 'stale') return c.json({ error: CHANGED }, 409);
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
