// An invitation is one link: mailed when a relay is set, handed over by whoever made it otherwise.
// Only the token's hash is stored, so a copy of the database is not a pocketful of sign-ins.
import { createHash, randomBytes } from 'node:crypto';
import { PASSWORD_MIN } from '@routly/contract';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { hashPassword } from '../auth/password.js';
import { limits } from '../config/limits.js';
import { columns, db } from '../db/client.js';
import { acrossOrgs, withOrg } from '../db/org.js';
import { type Invite, invite, organization, user } from '../db/schema.js';
import { personByEmail, splitName } from '../domain/people/index.js';
import { putInTrash, registerTrashKind } from '../domain/trash/index.js';
import { newId } from '../infra/id.js';
import { USED } from './link.js';
import type { Role } from './rbac.js';

registerTrashKind({
  kind: 'invite',
  table: 'invite',
  action: 'users.write',
  label: (row) => String(row.email),
});

const hash = (token: string) => createHash('sha256').update(token).digest('hex');

const newToken = () => randomBytes(32).toString('base64url');

/** Mints the token, stores only its hash, and hands the raw one back: the caller is the postman. */
export async function makeInvite(fields: {
  email: string;
  role: Role;
  createdBy: string | null;
}): Promise<{
  row: Invite;
  token: string;
}> {
  const token = newToken();
  const row = (
    await db
      .insert(invite)
      .values({
        id: newId(),
        email: fields.email.trim().toLowerCase(),
        role: fields.role,
        tokenHash: hash(token),
        createdBy: fields.createdBy,
        expiresAt: new Date(Date.now() + limits.access.invite),
      })
      .returning(columns(invite))
  )[0]!;
  return { row, token };
}

export async function invitedEmail(id: string): Promise<string | null> {
  const row = (
    await db
      .select({ email: invite.email })
      .from(invite)
      .where(and(eq(invite.id, id), isNull(invite.acceptedAt)))
  )[0];
  return row?.email ?? null;
}

/**
 * A fresh token for an invitation already made. The old link stops working, which is the whole
 * point: we cannot show a link twice, because we never kept it, so this is how it is replaced.
 */
export async function remintInvite(id: string): Promise<{ row: Invite; token: string } | null> {
  const token = newToken();
  const row = (
    await db
      .update(invite)
      .set({ tokenHash: hash(token), expiresAt: new Date(Date.now() + limits.access.invite) })
      .where(and(eq(invite.id, id), isNull(invite.acceptedAt)))
      .returning(columns(invite))
  )[0]!;
  return row ? { row, token } : null;
}

/** What the console lists: still unused, still in date. */
export async function outstandingInvites(): Promise<Invite[]> {
  return await db
    .select(columns(invite))
    .from(invite)
    .where(and(isNull(invite.acceptedAt), gt(invite.expiresAt, new Date())));
}

export async function withdrawInvite(
  id: string,
  by: { id: string | null; name: string } = { id: null, name: '' },
): Promise<boolean> {
  return (await putInTrash('invite', id, by)) !== null;
}

/**
 * The other end of the link: a person who has it chooses a name and a password, and that is the
 * only moment this install creates an account. The token is spent whether or not it is reused.
 */
export async function acceptInvite(
  token: string,
  name: string,
  password: string,
): Promise<{ ok: true; userId: string; name: string } | { ok: false; why: string }> {
  /// Nobody is signed in yet: the link says which organisation the person joins.
  const row = token
    ? (
        await acrossOrgs(() =>
          db
            .select({ ...columns(invite), org: invite.orgId })
            .from(invite)
            .innerJoin(organization, eq(organization.id, invite.orgId))
            .where(
              and(
                eq(invite.tokenHash, hash(token)),
                isNull(invite.acceptedAt),
                isNull(organization.deletedAt),
              ),
            ),
        )
      )[0]
    : undefined;
  if (!row) return USED;
  if (row.expiresAt.getTime() < Date.now()) return { ok: false, why: 'this link has expired' };
  if (password.length < PASSWORD_MIN) {
    return { ok: false, why: `a password of at least ${PASSWORD_MIN} characters` };
  }
  if (await personByEmail(row.email)) {
    return { ok: false, why: 'somebody already signs in with that address' };
  }

  return withOrg(row.org, () => join(row, name, password));
}

/// The invitation is claimed first, in the same transaction as the account: a second submit finds
/// it claimed, and a crash between the two leaves neither. The hash is computed before the
/// transaction so no connection is held while it runs.
async function join(
  row: { id: string; email: string; role: Role },
  name: string,
  password: string,
): Promise<{ ok: true; userId: string; name: string } | { ok: false; why: string }> {
  const passwordHash = await hashPassword(password);
  const shown = name.trim() || row.email;
  return db
    .transaction(async () => {
      const claimed = await db
        .update(invite)
        .set({ acceptedAt: new Date() })
        .where(and(eq(invite.id, row.id), isNull(invite.acceptedAt)))
        .returning({ id: invite.id });
      if (claimed.length === 0) return USED;

      const made = (
        await db
          .insert(user)
          .values({
            id: newId(),
            email: row.email,
            name: shown,
            ...splitName(shown),
            role: row.role,
            passwordHash,
          })
          .onConflictDoNothing()
          .returning(columns(user))
      )[0];
      if (!made) throw new TakenAddress();
      return { ok: true as const, userId: made.id, name: made.name };
    })
    .catch((err) => {
      if (err instanceof TakenAddress) return TAKEN;
      throw err;
    });
}

class TakenAddress extends Error {}
const TAKEN = { ok: false, why: 'somebody already signs in with that address' } as const;
