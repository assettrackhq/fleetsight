// Password hashing with scrypt from the standard library.
// The parameters travel in the hash, so raising them later leaves old hashes readable.
// scrypt runs on the thread pool: a synchronous call would hold every other request for its
// whole 25 ms.
import { randomBytes, type ScryptOptions, scrypt, timingSafeEqual } from 'node:crypto';

const derive = (plain: string, salt: Buffer, length: number, options: ScryptOptions) =>
  new Promise<Buffer>((resolve, reject) => {
    scrypt(plain, salt, length, options, (err, key) => (err ? reject(err) : resolve(key)));
  });

const N = 16384;
const r = 8;
const p = 1;
const KEY_LEN = 32;

export async function hashPassword(plain: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(plain, salt, KEY_LEN, { N, r, p });
  return ['scrypt', N, r, p, salt.toString('base64url'), key.toString('base64url')].join('$');
}

export async function checkPassword(plain: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, rawN, rawR, rawP, rawSalt, rawKey] = parts;
  const salt = Buffer.from(rawSalt ?? '', 'base64url');
  const want = Buffer.from(rawKey ?? '', 'base64url');
  if (!salt.length || !want.length) return false;

  const got = await derive(plain, salt, want.length, {
    N: Number(rawN),
    r: Number(rawR),
    p: Number(rawP),
  });
  return got.length === want.length && timingSafeEqual(got, want);
}

export function randomPassword(): string {
  return randomBytes(12).toString('base64url');
}
