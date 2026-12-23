// Third-party secrets at rest: AES-256-GCM under the install's FS_SECRET_KEY.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { env, SECRET_KEY_MIN } from '../config/env.js';

const VERSION = 'v1';
/// GCM's standard nonce and tag lengths.
const IV_BYTES = 12;
const TAG_BYTES = 16;

export const canSeal = () => env.secretKey.length >= SECRET_KEY_MIN;

/// The variable is a passphrase an operator types, not raw key bytes, so it is hashed down to the
/// 32 bytes AES-256 takes. A passphrase of 32 characters or more is enough entropy that a slow KDF
/// would add nothing here.
const key = () => {
  if (!canSeal()) throw new Error(`FS_SECRET_KEY must be at least ${SECRET_KEY_MIN} characters`);
  return createHash('sha256').update(env.secretKey).digest();
};

const b64 = (b: Buffer) => b.toString('base64url');

/**
 * `context` is bound in as additional data, so a sealed value copied to another row or another
 * organisation fails to open there instead of opening as the wrong secret.
 */
export function seal(plain: string, context: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key(), iv).setAAD(Buffer.from(context));
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return [VERSION, b64(iv), b64(cipher.getAuthTag()), b64(body)].join('.');
}

/** Throws on a value sealed under another key or context, or altered since. */
export function unseal(sealed: string, context: string): string {
  const [version, iv, tag, body] = sealed.split('.');
  if (version !== VERSION || !iv || !tag || body === undefined)
    throw new Error('not a sealed value');
  const decipher = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64url'), {
    authTagLength: TAG_BYTES,
  })
    .setAAD(Buffer.from(context))
    .setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([
    decipher.update(Buffer.from(body, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
}
