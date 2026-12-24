// Minting, hashing and reading an API key, and the short list of actions a key may reach.
// The token is shown once; the row keeps its SHA-256, so a stolen database is not a stolen key.

import { createHash, randomBytes } from 'node:crypto';
import { KEY_ACTIONS, keyCeiling } from '@routly/contract';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { limits } from '../config/limits.js';
import { columns, db } from '../db/client.js';
import { acrossOrgs, withOrg } from '../db/org.js';
import { type ApiKey, apiKey, organization, type User, user } from '../db/schema.js';
import { newId } from '../infra/id.js';
import { type Action, can, type Role } from './rbac.js';

/// A recognisable prefix is what lets a secret scanner find a key somebody pasted into a ticket.
export const PREFIX = 'fsk_';
/// 256 bits from the CSPRNG. There is nothing to guess and nothing to grind.
const SECRET_BYTES = 32;
/// The prefix and eight characters of the secret: enough to tell two keys apart in a list, far too
/// little to narrow the other 40.
const SHOWN_CHARS = PREFIX.length + 8;

export interface MintedKey {
  /// Handed to the person once, in the response that created the key, and never stored.
  token: string;
  hash: string;
  prefix: string;
}

/** A plain SHA-256 and not a KDF: 256 bits of CSPRNG has no password structure to attack, and a
 *  KDF on the hot path would cost tens of milliseconds on every agent call. */
export const hashApiKey = (token: string) => createHash('sha256').update(token).digest('hex');

export function mintApiKey(): MintedKey {
  const token = `${PREFIX}${randomBytes(SECRET_BYTES).toString('base64url')}`;
  return { token, hash: hashApiKey(token), prefix: token.slice(0, SHOWN_CHARS) };
}

/** The key in either header, or null. A bearer that is not a key is left alone: it may be anything
 *  else, and the session reader is the one that decides. */
export function readApiKeyHeader(req: { header(name: string): string | undefined }): string | null {
  const direct = req.header('x-api-key');
  if (direct?.startsWith(PREFIX)) return direct;
  const bearer = req.header('authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1];
  return bearer?.startsWith(PREFIX) ? bearer : null;
}

/// What a token that was sent came to: the key and its organisation, or why there is none. Nothing
/// at all (null) is for a request that sent no token.
export type KeyRead =
  | { key: ApiKey; org: string; ownerName: string }
  | { unresolved: 'revoked'; dead: DeadKey }
  | { unresolved: 'unknown' };

/// A revoked or ownerless key, named for the request log. Not a caller: it opens nothing.
export interface DeadKey {
  id: string;
  ownerId: string | null;
  ownerName: string;
  org: string;
}

/// The key's owner, and only in the key's own organisation: a row pointing across organisations
/// finds nobody, so it resolves as revoked rather than as a person somewhere else.
const ownerOf = and(eq(user.id, apiKey.ownerUserId), eq(user.orgId, apiKey.orgId));

/** A key as it acts: an owned one with its owner's current role and that role's ceiling, whatever
 *  was stored at mint. A key with no owner keeps its stored record, and never resolves. */
const asOwned = <K extends ApiKey>(key: K, ownerRole: Role | null): K =>
  ownerRole ? { ...key, role: ownerRole, actions: keyCeiling(ownerRole) } : key;

/**
 * The key a token stands for and its organisation, or the reason it stands for none, so the guard can
 * tell an agent whose key was revoked from one that sent nothing: the first goes looking for a new
 * key, the second for the header. The lookup is the hash itself, so nothing compares secrets: the
 * column is unique and a digest tells an attacker nothing.
 *
 * An expired key resolves: the guard refuses it by name for the same reason. A revoked one does not,
 * and neither does one with no owner: every key is a person's, and it acts with that person's role
 * as it stands now, so a demotion bites on the next call and nothing reaches past `keyCeiling`.
 * `lastUsedAt` is stamped at most once per `limits.access.keyTouch`, so the one read stays a read.
 */
export async function readApiKey(token: string | null): Promise<KeyRead | null> {
  if (!token) return null;
  const row = (
    await acrossOrgs(() =>
      db
        .select({
          key: columns(apiKey),
          org: apiKey.orgId,
          ownerRole: user.role,
          ownerName: user.name,
        })
        .from(apiKey)
        .leftJoin(user, ownerOf)
        .innerJoin(organization, eq(organization.id, apiKey.orgId))
        .where(and(eq(apiKey.hash, hashApiKey(token)), isNull(organization.deletedAt))),
    )
  )[0];
  if (!row) return { unresolved: 'unknown' };
  /// A null owner is a legacy fleet key or one whose person was removed: either way it is nobody's,
  /// and a key that is nobody's does not work, whatever its stored role says.
  const ownerName = row.ownerName ?? '';
  if (row.key.revokedAt || !row.ownerRole) {
    const { id, ownerUserId: ownerId } = row.key;
    return { unresolved: 'revoked', dead: { id, ownerId, ownerName, org: row.org } };
  }
  const owned = asOwned(row.key, row.ownerRole);

  const now = Date.now();
  if (row.key.lastUsedAt && now - row.key.lastUsedAt.getTime() < limits.access.keyTouch) {
    return { key: owned, org: row.org, ownerName };
  }
  const lastUsedAt = new Date(now);
  await withOrg(row.org, () =>
    db.update(apiKey).set({ lastUsedAt }).where(eq(apiKey.id, row.key.id)),
  );
  return { key: { ...owned, lastUsedAt }, org: row.org, ownerName };
}

/// Whom a key is minted for: it acts as this person, with their role as it stands at each call.
export type KeyOwner = Pick<User, 'id' | 'name' | 'role'>;

export type ListedKey = ApiKey & { ownerName: string | null };

/** Every key, or one person's, newest first, with the name of the person it belongs to. */
export async function listApiKeys(
  filter: { owner?: string; live?: boolean } = {},
): Promise<ListedKey[]> {
  const where = and(
    filter.owner === undefined ? undefined : eq(apiKey.ownerUserId, filter.owner),
    filter.live ? isNull(apiKey.revokedAt) : undefined,
  );
  const rows = await db
    .select({ key: columns(apiKey), ownerName: user.name, ownerRole: user.role })
    .from(apiKey)
    .leftJoin(user, ownerOf)
    .where(where)
    .orderBy(desc(apiKey.createdAt));
  return rows.map((row) => ({ ...asOwned(row.key, row.ownerRole), ownerName: row.ownerName }));
}

/** The stored row and the token that exists nowhere else. The role and set are stored as a record
 *  of the mint only: resolution reads the owner's role at each call, and the key has no term. */
export async function createApiKey(input: {
  name: string;
  owner: KeyOwner;
}): Promise<{ row: ApiKey; token: string }> {
  const minted = mintApiKey();
  const row = (
    await db
      .insert(apiKey)
      .values({
        id: newId(),
        name: input.name,
        role: input.owner.role,
        ownerUserId: input.owner.id,
        createdBy: input.owner.name,
        actions: keyCeiling(input.owner.role),
        expiresAt: null,
        prefix: minted.prefix,
        hash: minted.hash,
      })
      .returning(columns(apiKey))
  )[0]!;
  return { row, token: minted.token };
}

/** Mints a key only while its owner is under the install's live-key ceiling. The owner's row is
 *  locked for the count and the insert, so two concurrent mints cannot both spend the same spare
 *  slot and go over the cap. */
export async function createApiKeyWithinLimit(input: {
  name: string;
  owner: KeyOwner;
}): Promise<{ row: ApiKey; token: string } | { error: string }> {
  return db.transaction(async () => {
    const owner = (
      await db.select({ id: user.id }).from(user).where(eq(user.id, input.owner.id)).for('update')
    )[0];
    if (!owner) return { error: 'no such person' };
    const live = await listApiKeys({ owner: input.owner.id, live: true });
    if (live.length >= limits.access.keysMost) {
      return { error: `at most ${limits.access.keysMost} API keys: revoke one first` };
    }
    return createApiKey(input);
  });
}

/** Null when there is no such key, or when `owner` is given and the key is not theirs; `revoked`
 *  is false when it was already dead and nothing changed. */
export async function revokeApiKey(
  id: string,
  owner?: string,
): Promise<{ row: ApiKey; revoked: boolean } | null> {
  const row = (await db.select(columns(apiKey)).from(apiKey).where(eq(apiKey.id, id)))[0];
  if (!row || (owner !== undefined && row.ownerUserId !== owner)) return null;
  if (row.revokedAt) return { row, revoked: false };
  const dead = (
    await db
      .update(apiKey)
      .set({ revokedAt: new Date() })
      .where(eq(apiKey.id, id))
      .returning(columns(apiKey))
  )[0]!;
  return { row: dead, revoked: true };
}

/** Revokes every live key a person owns and returns them. On the ambient `db`, so a caller's
 *  transaction takes it in: the owner's removal sets `owner_user_id` to null, and a key left live
 *  then would work for nobody. */
export const revokeKeysOf = async (userId: string): Promise<ApiKey[]> =>
  await db
    .update(apiKey)
    .set({ revokedAt: new Date() })
    .where(and(eq(apiKey.ownerUserId, userId), isNull(apiKey.revokedAt)))
    .returning(columns(apiKey));

/// The ceiling a key is minted inside, and why those actions and no others, is in the contract.
export { KEY_ACTIONS, keyCeiling };

/// What the guard needs of a key, which is less than a row: a test builds this without a database.
export type KeyFacts = Pick<ApiKey, 'role' | 'actions' | 'expiresAt' | 'revokedAt'>;

export type KeyState = 'live' | 'revoked' | 'expired';

/** Whether the key itself still works, before any question about what it may do. */
export function keyState(key: Pick<ApiKey, 'expiresAt' | 'revokedAt'>, at = Date.now()): KeyState {
  if (key.revokedAt !== null) return 'revoked';
  if (key.expiresAt !== null && key.expiresAt.getTime() <= at) return 'expired';
  return 'live';
}

/** The actions this key may reach: its own set, never wider than its role allows. */
export const actionsOf = (key: Pick<ApiKey, 'role' | 'actions'>): Action[] =>
  keyCeiling(key.role).filter((a) => key.actions.includes(a));

/** Three questions, all of which have to be yes: the key is live, the action is open to keys at all
 *  and allowed to its role, and the key's own set names it. The role table stays the only place
 *  roles are decided. */
export const keyMay = (key: KeyFacts, action: Action, at = Date.now()) =>
  keyState(key, at) === 'live' && actionsOf(key).includes(action);

/** The lowest role that may do something, which is how the console labels a tool. */
export const needsRole = (action: Action | null): Role => {
  if (!action) return 'viewer';
  if (can('viewer', action)) return 'viewer';
  return can('operator', action) ? 'operator' : 'owner';
};
