// A new sign-in address, held aside until the link mailed to it is used. One change waits per
// person, so only the newest letter works; a restart forgets it and the person asks again.
import { createHash, randomBytes } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { endOtherSessions } from '../auth/session.js';
import { limits } from '../config/limits.js';
import { db, violatedUnique } from '../db/client.js';
import { withOrg } from '../db/org.js';
import { passwordReset, user } from '../db/schema.js';
import { atomically } from '../domain/core/index.js';
import { personOrg } from '../domain/people/index.js';
import { state } from '../ports/index.js';

interface Waiting {
  tokenHash: string;
  from: string;
  to: string;
  /// A digest of the password hash the change was asked under. A person who sets a new password
  /// because somebody else knew the old one also stops a change that somebody asked for.
  password: string;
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

const waiting = (userId: string) => `email-change:${userId}`;

/// 32 bytes in base64url. The token is the person's id followed by this many characters.
const SECRET_LENGTH = 43;

export async function makeEmailChange(
  me: { id: string; email: string; passwordHash: string },
  to: string,
): Promise<string> {
  const token = me.id + randomBytes(32).toString('base64url');
  await state().set<Waiting>(
    waiting(me.id),
    { tokenHash: digest(token), from: me.email, to, password: digest(me.passwordHash) },
    limits.access.emailChange,
  );
  return token;
}

/**
 * Spends the token. Every session of the person ends but the one in `cookie`, if it is theirs.
 * `record` runs in the same transaction, so a change that cannot be recorded does not happen.
 *
 * The waiting change is left to expire: it moves the account from an address it has left, so it
 * cannot be used twice, and deleting it here could take a newer one with it.
 */
export async function useEmailChange(
  token: string,
  cookie: string | undefined,
  record: (done: EmailChanged) => Promise<void>,
): Promise<EmailChanged | { why: string; taken: boolean }> {
  const userId = token.slice(0, -SECRET_LENGTH);
  const held = userId ? await state().get<Waiting>(waiting(userId)) : undefined;
  if (!held || held.tokenHash !== digest(token)) return SPENT;
  const org = await personOrg(userId);
  if (!org) return SPENT;
  return withOrg(org, async () => {
    try {
      return await atomically(async () => {
        const done = await move(userId, held, cookie);
        if (!('why' in done)) await record(done);
        return done;
      });
    } catch (err) {
      if (violatedUnique(err) !== null) return TAKEN;
      throw err;
    }
  });
}

/// The row lock makes a second use of the link wait, and then find the address already moved.
async function move(
  userId: string,
  held: Waiting,
  cookie: string | undefined,
): Promise<EmailChanged | typeof SPENT> {
  const found = (
    await db
      .select({ name: user.name, passwordHash: user.passwordHash })
      .from(user)
      .where(and(eq(user.id, userId), eq(user.email, held.from)))
      .for('update')
  )[0];
  if (!found || digest(found.passwordHash) !== held.password) return SPENT;
  await db.update(user).set({ email: held.to }).where(eq(user.id, userId));
  // A live reset link in the old mailbox would let whoever reads it take the account.
  await db.delete(passwordReset).where(eq(passwordReset.userId, userId));
  const sessionsEnded = await endOtherSessions(userId, cookie);
  return { userId, name: found.name, from: held.from, to: held.to, sessionsEnded };
}
