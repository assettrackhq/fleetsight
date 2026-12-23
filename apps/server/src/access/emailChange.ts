// A new sign-in address, held aside until the link mailed to it is used. One change waits per
// person, so only the newest letter works; a restart forgets it and the person asks again.
import { createHash, randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { endOtherSessions } from '../auth/session.js';
import { limits } from '../config/limits.js';
import { db, violatedUnique } from '../db/client.js';
import { withOrg } from '../db/org.js';
import { passwordReset, type User, user } from '../db/schema.js';
import { personOrg, raiseSignInVersion, whileUnchanged } from '../domain/people/index.js';
import { state } from '../ports/index.js';

interface Waiting {
  userId: string;
  to: string;
  /// The person's `signInVersion` this link belongs to. Making a newer link, using this one, a new
  /// password and turning two-step on or off all raise it in the transaction that does them, so the
  /// database alone decides whether a link is good, and a rollback gives the link back.
  version: number;
}

export interface EmailChanged {
  userId: string;
  name: string;
  from: string;
  to: string;
  sessionsEnded: number;
}

const SPENT = {
  why: 'this link has been used or has expired: ask for a new one',
  taken: false,
} as const;
const TAKEN = { why: 'somebody already signs in with that address', taken: true } as const;

const digest = (text: string) => createHash('sha256').update(text).digest('hex');

const waiting = (token: string) => `email-change:${digest(token)}`;

/**
 * Mints the token and ends any earlier one. `me` is the person as they were when they proved
 * themselves: null when how they sign in has changed since, because the account may now ask for
 * another proof.
 */
export async function makeEmailChange(
  me: Pick<User, 'id' | 'signInVersion'>,
  to: string,
): Promise<string | null> {
  const version = await whileUnchanged(me, () => raiseSignInVersion(me.id));
  if (version === 'stale') return null;
  // After the commit and under a key of its own: a commit that fails leaves the earlier link as it
  // was, and two asks cannot overwrite each other.
  const token = randomBytes(32).toString('base64url');
  await state().set<Waiting>(
    waiting(token),
    { userId: me.id, to, version },
    limits.access.emailChange,
  );
  return token;
}

/**
 * Spends the token. Every session of the person ends but the one in `cookie`, if it is theirs.
 * `record` runs in the same transaction, so a change that cannot be recorded does not happen.
 */
export async function useEmailChange(
  token: string,
  cookie: string | undefined,
  record: (done: EmailChanged) => Promise<void>,
): Promise<EmailChanged | { why: string; taken: boolean }> {
  const held = await state().get<Waiting>(waiting(token));
  const org = held && (await personOrg(held.userId));
  if (!org) return SPENT;
  return withOrg(org, async () => {
    try {
      const done = await whileUnchanged({ id: held.userId, signInVersion: held.version }, (now) =>
        move(now, held.to, cookie, record),
      );
      return done === 'stale' ? SPENT : done;
    } catch (err) {
      if (violatedUnique(err) !== null) return TAKEN;
      throw err;
    }
  });
}

/// Runs with the person locked. The new address raises their version, which is what spends the link.
async function move(
  { id: userId, name, email: from }: User,
  to: string,
  cookie: string | undefined,
  record: (done: EmailChanged) => Promise<void>,
): Promise<EmailChanged> {
  await db.update(user).set({ email: to }).where(eq(user.id, userId));
  // A live reset link in the old mailbox would let whoever reads it take the account.
  await db.delete(passwordReset).where(eq(passwordReset.userId, userId));
  const sessionsEnded = await endOtherSessions(userId, cookie);
  const done = { userId, name, from, to, sessionsEnded };
  await record(done);
  return done;
}
