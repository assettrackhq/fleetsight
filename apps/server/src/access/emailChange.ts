// A new sign-in address, held aside until the link mailed to it is used. One change waits per
// person, so only the newest letter works; a restart forgets it and the person asks again.
import { createHash, randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { endOtherSessions } from '../auth/session.js';
import { limits } from '../config/limits.js';
import { db, violatedUnique } from '../db/client.js';
import { withOrg } from '../db/org.js';
import { passwordReset, type User, user } from '../db/schema.js';
import { atomically } from '../domain/core/index.js';
import { lockPerson, personOrg } from '../domain/people/index.js';
import { state } from '../ports/index.js';

interface Waiting {
  tokenHash: string;
  from: string;
  to: string;
  /// A digest of the password hash and the authenticator secret the change was asked under. A person
  /// who sets a new password or turns two-step on, because somebody else knew the old password, also
  /// stops a change that somebody asked for.
  proof: string;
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

const proofOf = (person: Pick<User, 'passwordHash' | 'totpSecret'>) =>
  digest(JSON.stringify([person.passwordHash, person.totpSecret]));

const waiting = (userId: string) => `email-change:${userId}`;

/// 32 bytes in base64url. The token is the person's id followed by this many characters.
const SECRET_LENGTH = 43;

/**
 * Mints the token in place of any earlier one. `me` is the person as they were when they proved
 * themselves: null when their address, password or two-step has changed since, because the
 * account may now ask for another proof. The person's lock makes this and a use of the earlier
 * link wait for each other.
 */
export async function makeEmailChange(
  me: Pick<User, 'id' | 'email' | 'passwordHash' | 'totpSecret'>,
  to: string,
): Promise<string | null> {
  const token = me.id + randomBytes(32).toString('base64url');
  const proof = proofOf(me);
  return atomically(async () => {
    const now = await lockPerson(me.id);
    if (!now || now.email !== me.email || proofOf(now) !== proof) return null;
    await state().set<Waiting>(
      waiting(me.id),
      { tokenHash: digest(token), from: me.email, to, proof },
      limits.access.emailChange,
    );
    return token;
  });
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
  const userId = token.slice(0, -SECRET_LENGTH);
  const org = userId ? await personOrg(userId) : undefined;
  if (!org) return SPENT;
  return withOrg(org, async () => {
    try {
      return await atomically(async () => {
        const done = await move(userId, digest(token), cookie);
        if ('why' in done) return done;
        await record(done);
        // Last, so a change that fails leaves its link working, and under the person's lock, so it
        // is this change that goes and not a newer one.
        await state().delete(waiting(userId));
        return done;
      });
    } catch (err) {
      if (violatedUnique(err) !== null) return TAKEN;
      throw err;
    }
  });
}

/// The waiting change is read under the person's lock: read before it, a link already spent or
/// replaced by a newer one would still be used.
async function move(
  userId: string,
  tokenHash: string,
  cookie: string | undefined,
): Promise<EmailChanged | typeof SPENT> {
  const found = await lockPerson(userId);
  const held = await state().get<Waiting>(waiting(userId));
  if (!found || held?.tokenHash !== tokenHash) return SPENT;
  if (found.email !== held.from || proofOf(found) !== held.proof) return SPENT;
  await db.update(user).set({ email: held.to }).where(eq(user.id, userId));
  // A live reset link in the old mailbox would let whoever reads it take the account.
  await db.delete(passwordReset).where(eq(passwordReset.userId, userId));
  const sessionsEnded = await endOtherSessions(userId, cookie);
  return { userId, name: found.name, from: held.from, to: held.to, sessionsEnded };
}
