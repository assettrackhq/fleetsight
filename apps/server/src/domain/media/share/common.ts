// What a clip link and a screen link ask the same way: how long it lasts, whether this install
// lets this role share at all, and the watch grant that stands in for an account.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { Role } from '../../../access/rbac.js';
import { checkPassword, randomPassword } from '../../../auth/password.js';
import { limits } from '../../../config/limits.js';
import { columns, db } from '../../../db/client.js';
import { setting } from '../../../db/schema.js';
import { mayShare, readSettings } from '../../settings/index.js';

export { randomPassword };

/// Long enough that guessing one is not a strategy, short enough to paste into a message.
const TOKEN_BYTES = 24;

/// How long a link may last, asked the same way of a clip and of a screen. With no `days` the
/// owner's default applies, set under Settings → Sharing.
async function daysAsked(value: unknown): Promise<number | { error: string }> {
  const asked = Math.trunc(Number(value ?? (await readSettings()).sharing.defaultExpiryDays));
  if (!Number.isFinite(asked) || asked < 1 || asked > limits.shares.mostDays) {
    return { error: `a link lasts between 1 and ${limits.shares.mostDays} days` };
  }
  return asked;
}

export { daysAsked, TOKEN_BYTES };

/**
 * Why this role may not make a link, or null when it may. `rbac` has already said the role may
 * ever share; this asks whether the owner has turned it off since, which is a setting and so not
 * baked into the role table.
 */
export async function shareRefusal(role: Role, what: 'clip' | 'screen'): Promise<string | null> {
  if (await mayShare(role)) return null;
  return `this install does not let ${role === 'viewer' ? 'a' : 'an'} ${role} share a ${what}`;
}

/// A link somebody can still use. Revoked and expired both come back as nothing, so both answer
/// 404: a link that has been pulled should look like a link that never existed.
function usable<T extends { revokedAt: Date | null; expiresAt: Date }>(row: T | undefined) {
  if (!row || row.revokedAt) return null;
  return row.expiresAt.getTime() > Date.now() ? row : null;
}

export { usable };

/// No password, no clip or screen. An empty one is a wrong one, never "nothing to check".
export const passwordFits = async (
  link: { passwordHash: string },
  typed: unknown,
): Promise<boolean> =>
  typeof typed === 'string' && typed !== '' && (await checkPassword(typed, link.passwordHash));

/**
 * The key the watch grants are signed with, kept as a setting so a restart does not log every
 * recipient out of a link that is still live. Made on first use: nothing to put in an env file.
 */
async function grantKey(): Promise<Buffer> {
  const row = (
    await db.select(columns(setting)).from(setting).where(eq(setting.key, 'share.key'))
  )[0];
  if (typeof row?.value === 'string' && row.value) return Buffer.from(row.value, 'base64url');
  /// Two first uses at once both make a key; the one stored first is the one both sign with, or a
  /// grant signed with the loser would be refused on its next request.
  await db
    .insert(setting)
    .values({
      key: 'share.key',
      value: randomBytes(32).toString('base64url'),
      updatedAt: new Date(),
    })
    .onConflictDoNothing({ target: [setting.orgId, setting.key] });
  const [stored] = await db
    .select({ value: setting.value })
    .from(setting)
    .where(eq(setting.key, 'share.key'));
  return Buffer.from(stored?.value as string, 'base64url');
}

const sign = async (token: string, exp: string): Promise<string> =>
  createHmac('sha256', await grantKey())
    .update(`${token}.${exp}`)
    .digest('base64url');

/**
 * A watch grant, not a session: handed out once the password is right, and good for as long as
 * somebody sits and watches, never past the link's own end. `<expiry>.<signature>`, because the
 * recipient has no account and the proof has to travel with the request for the bytes.
 */
export async function watchGrant(token: string, linkEnds: Date): Promise<string> {
  const exp = String(Math.min(Date.now() + limits.shares.watchGrant, linkEnds.getTime()));
  return `${exp}.${await sign(token, exp)}`;
}

export async function granted(token: string, raw: string | undefined): Promise<boolean> {
  const [exp, signature] = (raw ?? '').split('.');
  if (!exp || !signature) return false;
  if (!(Number(exp) > Date.now())) return false;
  const want = Buffer.from(await sign(token, exp));
  const got = Buffer.from(signature);
  return want.length === got.length && timingSafeEqual(want, got);
}
