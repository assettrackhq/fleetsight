// The people who can sign in. The last owner cannot be demoted or removed: that would lock
// everybody out of Settings.
import './trash.js';
import {
  type Appearance,
  appearance,
  isZone,
  liveMutes,
  type Measurement,
  measurement,
  measurementOf,
  type Notifying,
  notifying,
  zoneNamed,
} from '@routly/contract';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { revokeKeysOf } from '../../access/apikey.js';
import { isRole } from '../../access/rbac.js';
import { limits } from '../../config/limits.js';
import { columns, db } from '../../db/client.js';
import { acrossOrgs } from '../../db/org.js';
import { type ApiKey, organization, type User, user } from '../../db/schema.js';
import { writeAudit } from '../../infra/audit.js';
import { newId } from '../../infra/id.js';
import { putInTrash } from '../trash/index.js';
import { fullName, splitName } from './names.js';

export const listPeople = async (): Promise<User[]> =>
  await db.select(columns(user)).from(user).orderBy(asc(user.name), asc(user.id));

/// An address is unique across organisations, and nobody is signed in yet to say whose it is.
export const personByEmail = async (email: string): Promise<User | undefined> =>
  (
    await acrossOrgs(() =>
      db
        .select(columns(user))
        .from(user)
        .innerJoin(organization, eq(organization.id, user.orgId))
        .where(and(eq(user.email, email), isNull(organization.deletedAt))),
    )
  )[0];

/// Whether the address is in use on the install. People of a deleted organisation cannot sign in, but
/// they keep theirs for the restore, so it is free for nobody else.
export const emailTaken = async (email: string): Promise<boolean> =>
  (await acrossOrgs(() => db.select({ id: user.id }).from(user).where(eq(user.email, email))))
    .length > 0;

/** The organisation a person belongs to, for the calls that find them before anyone signed in. */
export const personOrg = async (id: string): Promise<string | undefined> =>
  (await acrossOrgs(() => db.select({ org: user.orgId }).from(user).where(eq(user.id, id))))[0]
    ?.org;

const personById = async (id: string): Promise<User | undefined> =>
  (await db.select(columns(user)).from(user).where(eq(user.id, id)))[0];

/// The person as they are now, held until the surrounding transaction ends. What changes a sign-in
/// address or spends or replaces a reset link takes this first and the reset row after it: the
/// other order deadlocks with these.
export const lockPerson = async (id: string): Promise<User | undefined> =>
  (await db.select(columns(user)).from(user).where(eq(user.id, id)).for('update'))[0];

/**
 * Runs `work` in one transaction with the person locked, only while they still sign in the way `me`
 * does: 'stale' when their address, password or two-step has changed since `me` was read. Whatever
 * was proved against `me` (a password, a code, a session) is acted on through this, or a change that
 * ends sessions could be followed by an act of one it ended.
 */
export const whileUnchanged = <T>(
  me: Pick<User, 'id' | 'signInVersion'>,
  work: (now: User) => Promise<T>,
): Promise<T | 'stale'> =>
  db.transaction(async () => {
    const now = await lockPerson(me.id);
    return now?.signInVersion === me.signInVersion ? work(now) : 'stale';
  });

/// Makes everything decided on the person's current version stale; returns the version after it.
/// For a change the `sign_in_version` trigger does not see, such as a newer email link.
export const raiseSignInVersion = async (id: string): Promise<number> =>
  (
    await db
      .update(user)
      .set({ signInVersion: sql`${user.signInVersion} + 1` })
      .where(eq(user.id, id))
      .returning({ version: user.signInVersion })
  )[0]!.version;

/// Locks every owner row, in one fixed order, and counts them. Two owners demoting each other at
/// once both read two owners if they only count: the second waits here until the first commits, and
/// then sees the one that is left. Call it first in the transaction that changes an owner.
const lockOwners = async (): Promise<number> =>
  (
    await db
      .select({ id: user.id })
      .from(user)
      .where(eq(user.role, 'owner'))
      .orderBy(asc(user.id))
      .for('update')
  ).length;

export async function markSeen(id: string): Promise<void> {
  await db.update(user).set({ lastSeenAt: new Date() }).where(eq(user.id, id));
}

/// A person added from the box, not through an invitation: the CLI's first owner.
export async function addPerson(input: {
  email: string;
  name: string;
  role: User['role'];
  passwordHash: string;
}): Promise<User> {
  return (
    await db
      .insert(user)
      .values({ id: newId(), ...input, ...splitName(input.name.trim()) })
      .returning(columns(user))
  )[0]!;
}

export async function setPasswordHash(id: string, passwordHash: string): Promise<void> {
  await db.update(user).set({ passwordHash }).where(eq(user.id, id));
}

/**
 * How one person's console looks. The whole object is stored or nothing is: a half-written look
 * would leave the console guessing which fields it may trust. The route writes the audit row.
 */
export async function setAppearance(
  id: string,
  body: unknown,
): Promise<{ look: Appearance } | { refused: true }> {
  const parsed = appearance.safeParse(body);
  if (!parsed.success) return { refused: true };
  await db.update(user).set({ appearance: parsed.data }).where(eq(user.id, id));
  return { look: parsed.data };
}

/**
 * The units one person reads speeds, distances, volumes and temperatures in. Stored whole or not at
 * all, as a look is; the route writes the audit row.
 */
export async function setMeasurement(
  id: string,
  body: unknown,
): Promise<{ measurement: Measurement } | { refused: true }> {
  const parsed = measurement.safeParse(body);
  if (!parsed.success) return { refused: true };
  await db.update(user).set({ measurement: parsed.data }).where(eq(user.id, id));
  return { measurement: parsed.data };
}

/// Where somebody's own alarms reach them. Stored whole like a look, and for the same reason: a
/// half-written set would have the sweep guessing which fields it may trust. A mute that has
/// ended is dropped here, so the list a person reads back is the one in force. The route audits it.
export async function setNotifying(
  id: string,
  body: unknown,
  now = new Date(),
): Promise<{ notifying: Notifying } | { error: string }> {
  const parsed = notifying.safeParse(body);
  if (!parsed.success) return { error: 'not a set of choices this console knows' };
  const quiet = parsed.data.quiet;
  if (quiet && !isZone(quiet.zone)) return { error: `no such time zone: ${quiet.zone}` };
  const mutes = liveMutes(parsed.data.mutes, now);
  if (mutes.length > limits.alerts.mostMutes) {
    return { error: `at most ${limits.alerts.mostMutes} things muted at once` };
  }
  const saved = { ...parsed.data, mutes };
  await db.update(user).set({ notifying: saved }).where(eq(user.id, id));
  return { notifying: saved };
}

export type PersonRefusal = 'missing' | 'role' | 'last_owner' | 'nothing';

/** A new name and/or role for somebody. Blank names are ignored, as is a body with neither. */
export const updatePerson = (
  id: string,
  body: { role?: unknown; name?: unknown },
): Promise<{ person: User } | { refused: PersonRefusal }> =>
  db.transaction(async () => {
    const owners = await lockOwners();
    const found = await personById(id);
    if (!found) return { refused: 'missing' } as const;

    const patch: Partial<typeof user.$inferInsert> = {};
    if (typeof body.name === 'string' && body.name.trim()) {
      patch.name = body.name.trim();
      Object.assign(patch, splitName(patch.name));
    }
    if (body.role !== undefined) {
      if (!isRole(body.role)) return { refused: 'role' } as const;
      if (found.role === 'owner' && body.role !== 'owner' && owners === 1) {
        return { refused: 'last_owner' } as const;
      }
      patch.role = body.role;
    }
    if (Object.keys(patch).length === 0) return { refused: 'nothing' } as const;

    return {
      person: (
        await db.update(user).set(patch).where(eq(user.id, id)).returning(columns(user))
      )[0]!,
    };
  });

/// The units one person reads in, or the plain metric set for a person who never picked. An id that
/// names nobody gets the plain set too.
export async function personMeasurement(id: string): Promise<Measurement> {
  const found = (
    await db.select({ measurement: user.measurement }).from(user).where(eq(user.id, id))
  )[0];
  return measurementOf(found?.measurement);
}

/** Saves only the named person's valid IANA zone, or clears it. The route needs no audit row. */
export async function setTimezone(
  id: string,
  body: { timezone?: string | null },
): Promise<boolean> {
  const timezone = body.timezone ?? null;
  if (timezone !== null && !zoneNamed(timezone)) return false;
  return (
    (await db.update(user).set({ timezone }).where(eq(user.id, id)).returning({ id: user.id }))
      .length === 1
  );
}

/// A person's own name, in its two parts; the whole name is kept from them.
export async function setProfile(id: string, firstName: string, lastName: string): Promise<User> {
  return (
    await db
      .update(user)
      .set({ firstName, lastName, name: fullName(firstName, lastName) })
      .where(eq(user.id, id))
      .returning(columns(user))
  )[0]!;
}

/**
 * The person goes to the trash and their keys are revoked first, so a restore brings them back
 * without those keys: they stay revoked. Sessions, password resets and push subscriptions go with
 * the person and do not come back; a restored person signs in again.
 */
const erasePerson = (
  id: string,
  by: { id: string | null; name: string },
  expected?: Pick<User, 'id' | 'signInVersion'>,
): Promise<{ revoked: ApiKey[] } | 'missing' | 'last_owner' | 'stale'> =>
  db.transaction(async (tx) => {
    const owners = await lockOwners();
    // Non-owners are not among the owner rows above; locking the target covers them too.
    const found = await lockPerson(id);
    if (!found) return 'missing' as const;
    if (expected && found.signInVersion !== expected.signInVersion) return 'stale' as const;
    if (found.role === 'owner' && owners === 1) return 'last_owner' as const;
    const revoked = await revokeKeysOf(id);
    const { forgetTimeAlertPerson } = await import('../timeAlerts/index.js');
    for (const alertId of await forgetTimeAlertPerson(id, tx))
      await writeAudit(
        {
          actorId: by.id,
          actorName: by.name,
          action: 'time.alert.replace',
          target: alertId,
          detail: { personRemoved: id },
        },
        tx,
      );
    await putInTrash('person', id, by);
    return { revoked };
  });

export const removePerson = async (
  id: string,
  by: { id: string | null; name: string } = { id: null, name: '' },
): Promise<{ revoked: ApiKey[] } | 'missing' | 'last_owner'> => {
  const removed = await erasePerson(id, by);
  // Only the self-deletion entry point below can return a credential mismatch.
  if (removed === 'stale') throw new Error('administrative removal requires no credential proof');
  return removed;
};

/** Check the session's sign-in version while holding the person's and the owner rows' locks. */
export const removeOwnPerson = (
  id: string,
  by: { id: string | null; name: string },
  expected: Pick<User, 'id' | 'signInVersion'>,
): Promise<{ revoked: ApiKey[] } | 'missing' | 'last_owner' | 'stale'> =>
  erasePerson(id, by, expected);
