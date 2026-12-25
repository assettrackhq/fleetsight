import { type Appearance, DEVICE_STATES, type Measurement, type Notifying } from '@routly/contract';
import { bigint, index, integer, jsonb, pgTable, text } from 'drizzle-orm/pg-core';
import { type Action, ROLES } from '../../access/rbac.js';
import { byOrg, organization, orgId, type Row, stamp } from './shared.js';

export const user = pgTable(
  'user',
  {
    orgId: orgId(),
    id: text('id').primaryKey(),
    /// Unique across organisations: an address signs in to one, and sign-in finds it by the address.
    email: text('email').notNull().unique(),
    name: text('name').notNull().default(''),
    firstName: text('first_name').notNull().default(''),
    lastName: text('last_name').notNull().default(''),
    /// Three roles. The owner changes settings, an operator works the fleet, a viewer only looks.
    role: text('role', { enum: ROLES }).notNull().default('viewer'),
    passwordHash: text('password_hash').notNull(),
    /// The base32 TOTP secret; null until 2FA is turned on.
    totpSecret: text('totp_secret'),
    /// The SHA-256 of each backup code still unused; null until 2FA is turned on.
    totpBackupHashes: jsonb('totp_backup_hashes').$type<string[]>(),
    /// Counts the changes to how this person signs in. The trigger `sign_in_version` raises it with
    /// the address, the password or the authenticator, and when a removed person is restored;
    /// adding or removing a passkey raises it in code (`raiseSignInVersion`). So what was decided on one version is never good again after any of them, even once the values
    /// themselves are back.
    signInVersion: integer('sign_in_version').notNull().default(1),
    /// How this person asked their console to look; null until they saved one. The server never
    /// reads inside it — only the console gives these values meaning.
    appearance: jsonb('appearance').$type<Appearance>(),
    /// The units this person reads speeds, distances, volumes and temperatures in; null until they
    /// save a choice, which reads as the plain metric set. Missing fields read as their defaults.
    measurement: jsonb('measurement').$type<Partial<Measurement>>(),
    /// This person's own IANA zone. Null inherits the organization, then the browser, then UTC.
    timezone: text('timezone'),
    /// Where this person's alarms reach them; null until they saved a choice, which reads as
    /// the plain set.
    notifying: jsonb('notifying').$type<Partial<Notifying>>(),
    createdAt: stamp('created_at').notNull().defaultNow(),
    lastSeenAt: stamp('last_seen_at'),
  },
  (t) => [byOrg('user', t)],
);

export const session = pgTable(
  'session',
  {
    orgId: orgId(),
    /// The SHA-256 of the cookie, never the cookie: a stolen database is not a stolen login.
    tokenHash: text('token_hash').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    createdAt: stamp('created_at').notNull().defaultNow(),
    expiresAt: stamp('expires_at').notNull(),
  },
  (t) => [
    index('session_expiry').on(t.expiresAt),
    index('session_user').on(t.userId),
    byOrg('session', t),
  ],
);

export const invite = pgTable(
  'invite',
  {
    orgId: orgId(),
    id: text('id').primaryKey(),
    email: text('email').notNull(),
    role: text('role', { enum: ROLES }).notNull().default('viewer'),
    /// The SHA-256 of the link token, never the token itself.
    tokenHash: text('token_hash').notNull().unique(),
    /// Null once the person who made it has been removed: the invitation outlives them.
    createdBy: text('created_by').references(() => user.id, { onDelete: 'set null' }),
    createdAt: stamp('created_at').notNull().defaultNow(),
    expiresAt: stamp('expires_at').notNull(),
    acceptedAt: stamp('accepted_at'),
  },
  (t) => [byOrg('invite', t)],
);

/// A reset link mailed to a person who forgot their password. One per person at a time: asking again
/// replaces it, so only the newest letter works.
export const passwordReset = pgTable(
  'password_reset',
  {
    orgId: orgId(),
    userId: text('user_id')
      .primaryKey()
      .references(() => user.id, { onDelete: 'cascade' }),
    /// The SHA-256 of the link token, never the token itself.
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: stamp('expires_at').notNull(),
  },
  (t) => [byOrg('password_reset', t)],
);

/**
 * A passkey a person signs in with. Only its public half is here, so nothing in this row is a secret.
 */
export const passkey = pgTable(
  'passkey',
  {
    orgId: orgId(),
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    /// The authenticator's own id for it, base64url. Unique across organisations: sign-in finds the
    /// person by it.
    credentialId: text('credential_id').notNull().unique(),
    /// The COSE public key, base64url.
    publicKey: text('public_key').notNull(),
    /// The signature counter of the last sign-in; one that never counts, as a synced passkey's, is 0.
    counter: bigint('counter', { mode: 'number' }).notNull(),
    name: text('name').notNull(),
    createdAt: stamp('created_at').notNull().defaultNow(),
    lastUsedAt: stamp('last_used_at'),
  },
  (t) => [index('passkey_user').on(t.userId), byOrg('passkey', t)],
);

/**
 * A key an agent signs in with. The token is shown once when it is minted and never again: this row
 * keeps its digest and the first few characters, which is all the console needs to name it in a list.
 */
export const apiKey = pgTable(
  'api_key',
  {
    orgId: orgId(),
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    /// The same three roles people have, so one table decides what a person and a key may each do.
    role: text('role', { enum: ROLES }).notNull().default('viewer'),
    /// 'fsk_' and eight characters of the secret, for telling two keys apart on a screen.
    prefix: text('prefix').notNull(),
    /// Unique, which is also the index the Bearer header is resolved through.
    hash: text('hash').notNull().unique(),
    /// The person the key acts for; it resolves to their role at each call. Null once they are
    /// removed, and removing them revokes the key first, so a null owner is never a live key.
    ownerUserId: text('owner_user_id').references(() => user.id, { onDelete: 'set null' }),
    /// The name of whoever minted it, kept as text: the owner may be removed, and the audit row
    /// already keeps the id.
    createdBy: text('created_by').notNull().default(''),
    createdAt: stamp('created_at').notNull().defaultNow(),
    /// The actions this key may reach, always a subset of what its role allows and of the ceiling in
    /// `access/apikey.ts`.
    actions: jsonb('actions').notNull().$type<Action[]>(),
    /// When the key stops working. Null is a key that does not.
    expiresAt: stamp('expires_at'),
    lastUsedAt: stamp('last_used_at'),
    revokedAt: stamp('revoked_at'),
    /// Where the key may be used from; an empty list restricts nothing.
    ranges: jsonb('ranges').notNull().default([]).$type<string[]>(),
    countries: jsonb('countries').notNull().default([]).$type<string[]>(),
    /// Every country the key has been used from, as ISO codes. Kept past the request log's
    /// retention on purpose, and holds no address.
    countriesSeen: jsonb('countries_seen').notNull().default([]).$type<string[]>(),
    /// New countries its owner has not been told of yet, with the time of the first use from each.
    noticesDue: jsonb('notices_due')
      .notNull()
      .default([])
      .$type<{ country: string; at: string }[]>(),
  },
  (t) => [index('api_key_owner').on(t.ownerUserId), byOrg('api_key', t)],
);

export type User = Row<typeof user>;

export type Invite = Row<typeof invite>;

export type ApiKey = Row<typeof apiKey>;

/**
 * A browser that asked to be pushed this person's alarms. The endpoint is the push service's
 * address for that browser and is unique to it, so a browser that subscribes again replaces its row.
 */
export const pushSubscription = pgTable(
  'push_subscription',
  {
    orgId: orgId(),
    endpoint: text('endpoint').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    createdAt: stamp('created_at').notNull().defaultNow(),
  },
  (t) => [index('push_subscription_user').on(t.userId), byOrg('push_subscription', t)],
);

/**
 * A terminal asking to be signed in. Nobody's until a person approves it, so `org_id` is empty
 * while it waits and every lookup of a waiting row goes through `acrossOrgs`. Approval stores the
 * terms of the key and not the key: it is minted on the poll that collects it, so no secret is
 * ever written here.
 */
export const deviceLogin = pgTable(
  'device_login',
  {
    orgId: text('org_id').references(() => organization.id),
    id: text('id').primaryKey(),
    /// The SHA-256 of the poller's device code, never the code itself.
    deviceHash: text('device_hash').notNull().unique(),
    userCode: text('user_code').notNull().unique(),
    client: text('client').notNull().default(''),
    ip: text('ip').notNull().default(''),
    state: text('state', { enum: DEVICE_STATES }).notNull().default('pending'),
    createdAt: stamp('created_at').notNull().defaultNow(),
    expiresAt: stamp('expires_at').notNull(),
    approverId: text('approver_id'),
    approverName: text('approver_name'),
    keyName: text('key_name'),
    role: text('role', { enum: ROLES }),
    actions: jsonb('actions').$type<Action[]>(),
    keyExpiresAt: stamp('key_expires_at'),
    keyId: text('key_id'),
  },
  (t) => [index('device_login_expiry').on(t.expiresAt), byOrg('device_login', t)],
);

export type DeviceLogin = typeof deviceLogin.$inferSelect;
