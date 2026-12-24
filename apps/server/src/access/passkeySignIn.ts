// Signing in with a passkey: a challenge anyone may ask for, and the signed answer to it.

import type { PasskeySignIn } from '@routly/contract';
import {
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
} from '@simplewebauthn/server';
import { and, eq, isNull } from 'drizzle-orm';
import { startSession } from '../auth/session.js';
import { limits } from '../config/limits.js';
import { columns, db } from '../db/client.js';
import { acrossOrgs } from '../db/org.js';
import { organization, passkey, type User, user } from '../db/schema.js';
import { whileUnchanged } from '../domain/people/index.js';
import { state } from '../ports/index.js';
import type { PasskeySite } from './passkeySite.js';

const asked = (challenge: string) => `passkey-sign-in:${challenge}`;
const spent = (challenge: string) => `passkey-spent:${challenge}`;

export async function startPasskeySignIn(site: PasskeySite) {
  const { challenge } = await generateAuthenticationOptions({ rpID: site.host });
  await state().set(asked(challenge), true, limits.access.passkeyPending);
  return {
    challenge,
    rpId: site.host,
    timeout: limits.access.passkeyPending,
    userVerification: 'required' as const,
  };
}

/** An answer that checked out, and what was read to check it. Nothing is spent yet. */
export interface PasskeyProof {
  person: User;
  org: string;
  /// The authenticator checked a fingerprint, a face or a PIN, so the passkey is both factors.
  userVerified: boolean;
  challenge: string;
  passkeyId: string;
  counter: { was: number; now: number };
}

/// Null for every answer that is wrong in any way, so a caller cannot say which way it was.
export async function readPasskey(
  site: PasskeySite,
  answer: PasskeySignIn['answer'],
): Promise<PasskeyProof | null> {
  const challenge = challengeOf(answer.response.clientDataJSON);
  if (!challenge || !(await state().get(asked(challenge)))) return null;
  // The passkey and the person in one query: a removal between two would leave the person read after
  // it, whose version no longer gives the removal away.
  const row = (
    await acrossOrgs(() =>
      db
        .select({ passkey: columns(passkey), person: columns(user), org: user.orgId })
        .from(passkey)
        .innerJoin(user, eq(user.id, passkey.userId))
        .innerJoin(organization, eq(organization.id, user.orgId))
        .where(and(eq(passkey.credentialId, answer.id), isNull(organization.deletedAt))),
    )
  )[0];
  if (!row) return null;
  // The library only checks that the handle is text.
  if (answer.response.userHandle !== Buffer.from(row.person.id).toString('base64url')) return null;
  const read = await verifyAuthenticationResponse({
    response: { ...answer, clientExtensionResults: {} },
    expectedChallenge: challenge,
    expectedOrigin: site.origin,
    expectedRPID: site.host,
    credential: {
      id: row.passkey.credentialId,
      publicKey: new Uint8Array(Buffer.from(row.passkey.publicKey, 'base64url')),
      counter: row.passkey.counter,
    },
    // An answer without the flag is still one factor; the caller asks for the other.
    requireUserVerification: false,
    // The library throws on each check that fails.
  }).catch(() => null);
  if (!read?.verified) return null;
  return {
    person: row.person,
    org: row.org,
    userVerified: read.authenticationInfo.userVerified,
    challenge,
    passkeyId: row.passkey.id,
    counter: { was: row.passkey.counter, now: read.authenticationInfo.newCounter },
  };
}

/**
 * Opens the session and spends the answer. Null when the answer was spent meanwhile, or the passkey
 * or how the person signs in has changed since it was read.
 */
export async function openWithPasskey(proof: PasskeyProof) {
  const { challenge, counter } = proof;
  const opened = await whileUnchanged(proof.person, async () => {
    // The person is locked, but a counter that stays at 0 does not tell two uses of one answer
    // apart; this does. It outlives the challenge, which was kept for as long and earlier.
    if (!(await state().add(spent(challenge), true, limits.access.passkeyPending))) return null;
    const stamped = await db
      .update(passkey)
      .set({ counter: counter.now, lastUsedAt: new Date() })
      .where(and(eq(passkey.id, proof.passkeyId), eq(passkey.counter, counter.was)))
      .returning({ id: passkey.id });
    return stamped[0] ? startSession(proof.person.id) : null;
  });
  if (!opened || opened === 'stale') return null;
  await state().delete(asked(challenge));
  return opened;
}

function challengeOf(clientDataJSON: string): string | null {
  try {
    const said = JSON.parse(Buffer.from(clientDataJSON, 'base64url').toString()) as unknown;
    const challenge = (said as { challenge?: unknown } | null)?.challenge;
    return typeof challenge === 'string' ? challenge : null;
  } catch {
    return null;
  }
}
