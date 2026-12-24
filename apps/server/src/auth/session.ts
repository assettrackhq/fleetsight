// Cookie sessions in a table. The cookie is random; only its hash is stored.
// Expired rows are deleted on read, so there is no session sweep to schedule.
import { createHash, randomBytes } from 'node:crypto';
import { and, eq, gt, isNull, lt, ne, sql } from 'drizzle-orm';
import { env } from '../config/env.js';
import { DAY_MS } from '../config/time.js';
import { deleteInBites } from '../db/bites.js';
import { changed, columns, db } from '../db/client.js';
import { acrossOrgs } from '../db/org.js';
import { organization, session, type User, user } from '../db/schema.js';

export const COOKIE = 'fs_session';

/// The stored form of a cookie, for an edition that keeps its own record of a session it opened.
export function tokenHash(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export async function startSession(userId: string): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + env.sessionTtlDays * DAY_MS);
  await db.insert(session).values({ tokenHash: tokenHash(token), userId, expiresAt });
  return { token, expiresAt };
}

/** The person a cookie stands for and their organisation, or null. */
export async function readSession(
  token: string | undefined,
): Promise<{ user: User; org: string } | null> {
  if (!token) return null;
  const row = (
    await acrossOrgs(() =>
      db
        .select({ user: columns(user), org: user.orgId })
        .from(session)
        .innerJoin(user, eq(user.id, session.userId))
        .innerJoin(organization, eq(organization.id, user.orgId))
        .where(
          and(
            eq(session.tokenHash, tokenHash(token)),
            gt(session.expiresAt, new Date()),
            isNull(organization.deletedAt),
          ),
        ),
    )
  )[0];
  return row ?? null;
}

export async function endSession(token: string | undefined): Promise<void> {
  if (!token) return;
  await db.delete(session).where(eq(session.tokenHash, tokenHash(token)));
}

/**
 * Every other session this person holds, which is what a password change is for: the password was
 * changed because somebody else may have had it, and a cookie taken before the change would
 * otherwise outlive it by a month.
 */
export async function endOtherSessions(userId: string, keep: string | undefined): Promise<number> {
  const mine = eq(session.userId, userId);
  return changed(
    await db.delete(session).where(keep ? and(mine, ne(session.tokenHash, tokenHash(keep))) : mine),
  );
}

export function dropExpiredSessions(): Promise<number> {
  const now = new Date();
  return deleteInBites(
    (bite) => sql`
      delete from ${session} where ${session.tokenHash} in (
        select token_hash from ${session} where ${lt(session.expiresAt, now)} limit ${bite}
      )`,
  );
}
