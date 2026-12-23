// A person's own sign-in address: asked for with proof, changed by the link mailed to the new one.
import { emailChange } from '@routly/contract';
import { Hono } from 'hono';
import { getCookie } from 'hono/cookie';
import { type EmailChanged, makeEmailChange, useEmailChange } from '../access/emailChange.js';
import { spendAuthenticatorCode } from '../access/twofactor.js';
import { checkPassword } from '../auth/password.js';
import { COOKIE } from '../auth/session.js';
import { env } from '../config/env.js';
import { limits } from '../config/limits.js';
import { MINUTE_MS } from '../config/time.js';
import type { User } from '../db/schema.js';
import { personByEmail } from '../domain/people/index.js';
import { accountLetter, readSettings } from '../domain/settings/index.js';
import { callerIp, writeAudit } from '../infra/audit.js';
import { failed } from '../infra/log.js';
import { sendMail } from '../infra/mail.js';
import { noteFailure } from '../infra/throttle.js';
import {
  asPerson,
  bodyOf,
  CHANGED,
  mailsLinks,
  oneTry,
  reproved,
  signedIn,
  textOf,
  type Vars,
} from './kit.js';

export const ownEmail = new Hono<Vars>();

/// Making a link ends the one before it, whether or not its letter leaves.
const LETTER_UNSENT =
  'the letter could not be sent, and a link sent earlier no longer works: try again later';

/// The password first: a wrong one must not use up the code typed beside it.
const provedInFull = async (me: User, password: string, code: string): Promise<boolean> =>
  (await checkPassword(password, me.passwordHash)) &&
  (me.totpSecret === null || (await spendAuthenticatorCode(me, code)));

ownEmail.post('/', signedIn, async (c) => {
  const me = c.get('user')!;
  if (!mailsLinks()) {
    return c.json({ error: 'this install sends no mail: it has to be set up first' }, 503);
  }
  const raw = await bodyOf<Record<string, unknown>>(c);
  const email = textOf(raw.email).trim().toLowerCase();
  const body = emailChange.safeParse({ ...raw, email });
  if (!body.success) return c.json({ error: 'an email address and your password' }, 400);
  if (email === me.email) return c.json({ error: 'you already sign in with that address' }, 400);

  return reproved(
    c,
    me,
    () => provedInFull(me, body.data.password, body.data.code ?? ''),
    me.totpSecret === null ? 'wrong password' : 'wrong password or code',
    () => {
      // Counted per person whatever the answer: each ask either writes to a stranger's mailbox or
      // says whether an address signs in here.
      const asks = `email-change:${me.id}`;
      return oneTry(c, asks, async () => {
        await noteFailure(asks);
        if (await personByEmail(email)) {
          return c.json({ error: 'somebody already signs in with that address' }, 409);
        }
        const token = await makeEmailChange(me, email);
        if (!token) {
          return c.json({ error: CHANGED }, 409);
        }
        if (!(await mailLink(me, email, token))) {
          return c.json({ error: LETTER_UNSENT }, 502);
        }
        return c.json({ ok: true });
      });
    },
  );
});

/// The link carries its own proof, so it works in a browser nobody is signed in to.
ownEmail.post('/confirm', async (c) => {
  const token = textOf((await bodyOf<{ token?: unknown }>(c)).token);
  const done = await useEmailChange(token, getCookie(c, COOKIE), (change) =>
    writeAudit({
      actorId: change.userId,
      actorName: change.name,
      action: 'users.email',
      target: change.userId,
      detail: { from: change.from, to: change.to, sessionsEnded: change.sessionsEnded },
      ip: callerIp(c),
    }),
  );
  if ('why' in done) return c.json({ error: done.why }, done.taken ? 409 : 400);
  void asPerson(done.userId, () => tellOldAddress(done)).catch((err) =>
    failed('email change notice failed', err),
  );
  return c.json({ ok: true });
});

/// The origin is FS_CONSOLE_URL and never the request's Host, as for a reset letter.
async function mailLink(me: User, to: string, token: string): Promise<boolean> {
  const link = `${new URL(env.consoleUrl).origin}/confirm-email/${token}`;
  const fleet = (await readSettings()).fleetName;
  const letter = await accountLetter({
    subject: `Confirm your new email for ${fleet}`,
    heading: 'Confirm your new email',
    blocks: [
      { text: `${me.name || me.email} asked to sign in to ${fleet} with ${to}.` },
      {
        text: `The link works once, for ${Math.round(limits.access.emailChange / MINUTE_MS)} minutes. If you did not ask, ignore this letter: nothing changes.`,
      },
    ],
    button: { label: 'Confirm this email', url: link },
  });
  return sendMail({ to, ...letter });
}

/// The new address is left out: whoever reads the old mailbox now may not be the person.
async function tellOldAddress({ from }: EmailChanged): Promise<void> {
  const fleet = (await readSettings()).fleetName;
  const letter = await accountLetter({
    subject: `Your email for ${fleet} was changed`,
    heading: 'Your email was changed',
    blocks: [
      { text: `${from} no longer signs in to ${fleet}: the account has a new email.` },
      { text: `If you did not change it, tell an owner of ${fleet} at once.` },
    ],
    button: { label: 'Open the console', url: new URL(env.consoleUrl).origin },
  });
  await sendMail({ to: from, ...letter });
}
