// A person's own passkeys: listed, added and removed. Signing in with one is in passkeySignIn.ts.

import type { PasskeyAdd } from '@routly/contract';
import { generateRegistrationOptions, verifyRegistrationResponse } from '@simplewebauthn/server';
import { and, asc, eq } from 'drizzle-orm';
import { endOtherSessions } from '../auth/session.js';
import { limits } from '../config/limits.js';
import { db, violatedUnique } from '../db/client.js';
import { passkey, type User } from '../db/schema.js';
import { raiseSignInVersion, whileUnchanged } from '../domain/people/index.js';
import { newId } from '../infra/id.js';
import { state } from '../ports/index.js';
import type { PasskeySite } from './passkeySite.js';

/// What the console is shown of a passkey.
const shown = {
  id: passkey.id,
  name: passkey.name,
  createdAt: passkey.createdAt,
  lastUsedAt: passkey.lastUsedAt,
};

export const passkeysOf = async (userId: string) =>
  await db
    .select(shown)
    .from(passkey)
    .where(eq(passkey.userId, userId))
    .orderBy(asc(passkey.createdAt), asc(passkey.id));

/// A reset takes the account back from whoever may hold it, and a passkey they added would outlive
/// the password. Call it in the transaction that sets the new one.
export async function dropPasskeysOf(userId: string): Promise<void> {
  await db.delete(passkey).where(eq(passkey.userId, userId));
}

/// One per person: starting again replaces the challenge before it. `version` is the person's
/// `signInVersion` when they proved themselves, so any change to how they sign in makes it stale.
interface Adding {
  challenge: string;
  version: number;
}

const adding = (userId: string) => `passkey-add:${userId}`;

/** The options for the browser's own dialog, or 'full' when the person holds as many as they may. */
export async function startPasskey(me: User, site: PasskeySite, install: string) {
  const held = await db
    .select({ id: passkey.credentialId })
    .from(passkey)
    .where(eq(passkey.userId, me.id));
  if (held.length >= limits.access.passkeysMost) return 'full';
  const options = await generateRegistrationOptions({
    rpName: install,
    rpID: site.host,
    userName: me.email,
    userDisplayName: me.name || me.email,
    // Sign-in compares the handle the authenticator gives back with the passkey's own person.
    userID: new TextEncoder().encode(me.id),
    timeout: limits.access.passkeyPending,
    attestationType: 'none',
    // One handle per person means an authenticator would replace the passkey it already holds.
    excludeCredentials: held,
    // Only a passkey the authenticator stores itself can be offered before anyone typed an address.
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
  });
  await state().set<Adding>(
    adding(me.id),
    { challenge: options.challenge, version: me.signInVersion },
    limits.access.passkeyPending,
  );
  return options;
}

/**
 * Keeps the passkey the browser made. The challenge is gone at the first answer, right or wrong.
 * `record` runs in the same transaction, so a passkey that cannot be recorded is not kept.
 */
export async function addPasskey(
  me: User,
  site: PasskeySite,
  { name, answer }: PasskeyAdd,
  record: () => Promise<void>,
) {
  const held = await state().get<Adding>(adding(me.id));
  await state().delete(adding(me.id));
  if (!held || answer.clientExtensionResults.credProps?.rk === false) return 'refused';
  const made = await verifyRegistrationResponse({
    response: answer,
    expectedChallenge: held.challenge,
    expectedOrigin: site.origin,
    expectedRPID: site.host,
    // The library throws on each check that fails, and which one it was is nothing to act on.
  }).catch(() => null);
  if (!made?.verified) return 'refused';
  const { credential } = made.registrationInfo;
  try {
    return await whileUnchanged({ id: me.id, signInVersion: held.version }, async () => {
      if ((await passkeysOf(me.id)).length >= limits.access.passkeysMost) return 'full';
      const row = (
        await db
          .insert(passkey)
          .values({
            id: newId(),
            userId: me.id,
            credentialId: credential.id,
            publicKey: Buffer.from(credential.publicKey).toString('base64url'),
            counter: credential.counter,
            name,
          })
          .returning(shown)
      )[0]!;
      await raiseSignInVersion(me.id);
      await record();
      return row;
    });
  } catch (err) {
    if (violatedUnique(err) !== null) return 'taken';
    throw err;
  }
}

/**
 * Removes one of the person's own passkeys and ends every session but the one in `cookie`: a
 * passkey is often removed because the device is lost. Raising the version makes a sign-in that
 * read the passkey just before open nothing.
 */
export const removePasskey = (
  me: User,
  id: string,
  cookie: string | undefined,
  record: (done: { name: string; sessionsEnded: number }) => Promise<void>,
): Promise<'removed' | 'missing' | 'stale'> =>
  whileUnchanged(me, async () => {
    const gone = await db
      .delete(passkey)
      .where(and(eq(passkey.id, id), eq(passkey.userId, me.id)))
      .returning({ name: passkey.name });
    if (!gone[0]) return 'missing';
    await raiseSignInVersion(me.id);
    await record({ name: gone[0].name, sessionsEnded: await endOtherSessions(me.id, cookie) });
    return 'removed';
  });
