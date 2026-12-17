// The second step at sign-in: a secret held aside until it is proven, then backup codes.
// Codes are stored as hashes and spent on use, the same rule the invitation token follows.
import { createHash, randomBytes } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { limits } from '../config/limits.js';
import { SECOND_MS } from '../config/time.js';
import { db } from '../db/client.js';
import type { Row } from '../db/schema/shared.js';
import { user } from '../db/schema.js';
import { newTotpSecret, otpauthUrl, totpStep } from '../infra/totp.js';
import { state } from '../ports/index.js';

/** How many codes to write down, which is also how many sign-ins a lost phone is worth. */
const BACKUP_CODES = 8;

/** A setup begun and never finished is forgotten: the secret never reaches the database. */
const pending = (id: string) => `totp-setup:${id}`;

const STEP_MS = 30 * SECOND_MS;

/**
 * The steps a sign-in already spent, per person. Six digits read off a shoulder or out of a proxy
 * log stay valid for the rest of their window, and the window is three steps wide; remembering the
 * step that worked is what makes one code worth one sign-in.
 */
/// A code is accepted one step either side of its own, so from the first moment it can be spent to
/// the last it is three steps; remembered for less, a code spent early is good again at the end.
function spend(id: string, step: number): Promise<boolean> {
  return state().add(`totp:${id}:${step}`, true, 3 * STEP_MS);
}

/** Printed in fours with a dash, compared without it: people retype what they see. */
const plain = (code: string) =>
  code
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

const hash = (code: string) => createHash('sha256').update(plain(code)).digest('hex');

const newBackupCode = () => {
  const raw = randomBytes(4).toString('hex');
  return `${raw.slice(0, 4)}-${raw.slice(4)}`;
};

/** Hands back the secret to type into an authenticator. Nothing is turned on until it comes back. */
export async function startTwoFactor(me: {
  id: string;
  email: string;
}): Promise<{ secret: string; uri: string }> {
  const secret = newTotpSecret();
  await state().set(pending(me.id), secret, limits.access.twoFactorPending);
  return { secret, uri: otpauthUrl(secret, me.email) };
}

/** The proof: one code from the app they just set up. The backup codes are shown once, here. */
export async function confirmTwoFactor(
  id: string,
  code: string,
): Promise<{ backupCodes: string[] } | null> {
  const secret = await state().get<string>(pending(id));
  /// Spent like any other: two confirms with one code would both write backup codes, and the code
  /// that turned the step on would sign in for the rest of its window.
  const step = secret ? totpStep(secret, code, Date.now()) : null;
  if (step === null || !(await spend(id, step))) return null;

  const backupCodes = Array.from({ length: BACKUP_CODES }, newBackupCode);
  await db
    .update(user)
    .set({ totpSecret: secret, totpBackupHashes: backupCodes.map(hash) })
    .where(eq(user.id, id));
  await state().delete(pending(id));
  return { backupCodes };
}

/**
 * Turning it off. The route asks for the password or a fresh code first: a borrowed session must
 * not be able to take the second step away, since that is the step the borrowing was meant to stop.
 */
export async function stopTwoFactor(id: string): Promise<void> {
  await state().delete(pending(id));
  await db.update(user).set({ totpSecret: null, totpBackupHashes: null }).where(eq(user.id, id));
}

/// A code from the authenticator for the secret already on, taken once: for the calls that ask a
/// signed-in person to prove themselves again. A backup code is not accepted here.
export async function spendAuthenticatorCode(
  row: { id: string; totpSecret: string | null },
  code: string,
): Promise<boolean> {
  const step = totpStep(row.totpSecret, code, Date.now());
  return step !== null && spend(row.id, step);
}

/**
 * The second step itself. A backup code is spent whether or not the sign-in that follows works:
 * one written-down code, one use.
 */
export async function checkSecondStep(row: Row<typeof user>, code: string): Promise<boolean> {
  const now = Date.now();
  const step = totpStep(row.totpSecret, code, now);
  if (step !== null) return spend(row.id, step);

  if (!row.totpBackupHashes) return false;
  const used = hash(code);
  /// Taken out in the update that checks it is there, so two sign-ins with one code get one row.
  const spent = await db
    .update(user)
    .set({ totpBackupHashes: sql`${user.totpBackupHashes} - ${used}::text` })
    .where(and(eq(user.id, row.id), sql`${user.totpBackupHashes} ? ${used}`))
    .returning({ id: user.id });
  return spent.length > 0;
}
