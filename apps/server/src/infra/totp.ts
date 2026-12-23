// The six digits from an authenticator app: RFC 6238 over RFC 4226, and base32 to carry the secret.
// Twenty lines of HMAC against a dependency in the sign-in path — the standard is short and frozen.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { SECOND_MS } from '../config/time.js';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** RFC 4648 base32, no padding: what every authenticator app expects in an otpauth URL. */
export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(text: string): Buffer {
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const char of text.toUpperCase().replace(/=+$/, '')) {
    const index = ALPHABET.indexOf(char);
    if (index < 0) continue;
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** 160 bits, which is what the RFC recommends and what every app accepts. */
export const newTotpSecret = () => base32Encode(randomBytes(20));

const STEP_S = 30;
const DIGITS = 6;

/**
 * One code for one 30-second step. The dynamic truncation at the end is the part worth
 * reading twice: the last nibble of the digest picks where in it to read four bytes, the
 * top bit of those is masked off so the number is never negative, and what is left modulo
 * a million is the code. SHA-1 is not a choice here — it is what the authenticator apps
 * implement, and the security of the scheme does not rest on the hash's collision resistance.
 */
export function codeAt(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac('sha1', base32Decode(secret)).update(counter).digest();
  const offset = digest[digest.length - 1]! & 0x0f;
  const binary = digest.readUInt32BE(offset) & 0x7fffffff;
  return String(binary % 10 ** DIGITS).padStart(DIGITS, '0');
}

/**
 * A phone's clock and a server's clock are never quite the same, and someone reading six
 * digits aloud takes a moment. One step either side is the usual window: ninety seconds of
 * tolerance, against a code that can be tried a limited number of times anyway.
 */
export function verifyTotp(secret: string | null, code: string, now = Date.now()): boolean {
  return totpStep(secret, code, now) !== null;
}

/**
 * The step a code belongs to, or null when it belongs to none. The caller that must not take one
 * code twice needs to know which step it accepted, and a boolean cannot say.
 */
export function totpStep(secret: string | null, code: string, now = Date.now()): number | null {
  if (!secret) return null;
  const given = code.replace(/\D/g, '');
  if (given.length !== DIGITS) return null;
  const step = Math.floor(now / SECOND_MS / STEP_S);
  for (const drift of [0, -1, 1]) {
    const want = Buffer.from(codeAt(secret, step + drift));
    const got = Buffer.from(given);
    if (want.length === got.length && timingSafeEqual(want, got)) return step + drift;
  }
  return null;
}

/** What goes into the otpauth line, which the console shows as text because it ships no QR. */
export function otpauthUrl(secret: string, email: string, issuer = 'Routly'): string {
  const label = encodeURIComponent(`${issuer}:${email}`);
  const params = new URLSearchParams({
    secret,
    issuer,
    algorithm: 'SHA1',
    digits: String(DIGITS),
    period: String(STEP_S),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}
