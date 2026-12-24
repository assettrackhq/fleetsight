// A forgotten password, mended by a link mailed to the address the account signs in with.
// Only the token's hash is stored, as with an invitation.
import { createHash, randomBytes } from 'node:crypto';
import { PASSWORD_MIN } from '@routly/contract';
import { and, eq, isNull } from 'drizzle-orm';
import { hashPassword } from '../auth/password.js';
import { endOtherSessions } from '../auth/session.js';
import { limits } from '../config/limits.js';
import { columns, db } from '../db/client.js';
import { acrossOrgs, withOrg } from '../db/org.js';
import { organization, passwordReset, user } from '../db/schema.js';
import { atomically } from '../domain/core/index.js';
import { lockPerson, setPasswordHash } from '../domain/people/index.js';
import { USED } from './link.js';
import { dropPasskeysOf } from './passkeys.js';

const hash = (token: string) => createHash('sha256').update(token).digest('hex');

/**
 * Mints the token and stores its hash in place of any earlier one, so an older letter stops working.
 * Null when the person no longer signs in with `email`, the address the letter would go to. The lock
 * makes an email change and this wait for each other: the change deletes a reset stored before it.
 */
export async function makeReset(userId: string, email: string): Promise<string | null> {
  const token = randomBytes(32).toString('base64url');
  const row = { tokenHash: hash(token), expiresAt: new Date(Date.now() + limits.access.reset) };
  return atomically(async () => {
    if ((await lockPerson(userId))?.email !== email) return null;
    await db
      .insert(passwordReset)
      .values({ userId, ...row })
      .onConflictDoUpdate({ target: passwordReset.userId, set: row });
    return token;
  });
}

/**
 * Spends the token on a new password. Every session and passkey of the person ends with it: a reset
 * is asked for because the password is lost, and that may be because someone else has it.
 */
export async function useReset(
  token: string,
  password: string,
): Promise<{ ok: true; userId: string; name: string } | { ok: false; why: string }> {
  if (password.length < PASSWORD_MIN) {
    return { ok: false, why: `a password of at least ${PASSWORD_MIN} characters` };
  }
  const row = token
    ? (
        await acrossOrgs(() =>
          db
            .select({ ...columns(passwordReset), org: passwordReset.orgId })
            .from(passwordReset)
            .innerJoin(organization, eq(organization.id, passwordReset.orgId))
            .where(and(eq(passwordReset.tokenHash, hash(token)), isNull(organization.deletedAt))),
        )
      )[0]
    : undefined;
  if (!row) return USED;
  return withOrg(row.org, () => spend(row, password));
}

async function spend(
  row: { userId: string; tokenHash: string },
  password: string,
): Promise<{ ok: true; userId: string; name: string } | { ok: false; why: string }> {
  const passwordHash = await hashPassword(password);
  /// The delete is the spend: only the call whose delete returns the row may go on, so two
  /// requests with one token cannot both set a password. The token, the password, the
  /// sessions and the passkeys change together, so a failure halfway leaves the link working and nothing changed.
  const spent = await atomically(async () => {
    await lockPerson(row.userId);
    const taken = await db
      .delete(passwordReset)
      .where(and(eq(passwordReset.userId, row.userId), eq(passwordReset.tokenHash, row.tokenHash)))
      .returning({ expiresAt: passwordReset.expiresAt });
    if (taken.length === 0) return USED;
    if (taken[0]!.expiresAt.getTime() < Date.now())
      return { ok: false as const, why: 'this link has expired' };
    await setPasswordHash(row.userId, passwordHash);
    await endOtherSessions(row.userId, undefined);
    await dropPasskeysOf(row.userId);
    return null;
  });
  if (spent) return spent;
  const name = (await db.select({ name: user.name }).from(user).where(eq(user.id, row.userId)))[0]
    ?.name;
  return { ok: true, userId: row.userId, name: name ?? '' };
}
