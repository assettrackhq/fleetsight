// The second factor is checked against RFC 6238's own vectors, not against itself.
// A TOTP that agrees only with this codebase agrees with no authenticator app.
import { describe, expect, it } from 'vitest';
import { base32Decode, base32Encode, otpauthUrl, verifyTotp } from './totp.js';

/**
 * RFC 6238 Appendix B, the SHA-1 rows. The seed there is the ASCII "12345678901234567890";
 * the published codes are eight digits and ours are six, so the expectation is their last
 * six — which is the same truncation with a smaller modulus, not a different algorithm.
 */
const SEED = base32Encode(Buffer.from('12345678901234567890', 'ascii'));

const VECTORS: [seconds: number, code: string][] = [
  [59, '287082'],
  [1_111_111_109, '081804'],
  [1_111_111_111, '050471'],
  [1_234_567_890, '005924'],
  [2_000_000_000, '279037'],
  [20_000_000_000, '353130'],
];

describe('totp', () => {
  it('matches the RFC 6238 vectors', () => {
    expect(SEED).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    for (const [seconds, code] of VECTORS) {
      expect(verifyTotp(SEED, code, seconds * 1000)).toBe(true);
    }
  });

  it('accepts one step either side and nothing further', () => {
    const [seconds, code] = VECTORS[1]!;
    const at = seconds * 1000;
    expect(verifyTotp(SEED, code, at + 30_000)).toBe(true);
    expect(verifyTotp(SEED, code, at - 30_000)).toBe(true);
    expect(verifyTotp(SEED, code, at + 90_000)).toBe(false);
    expect(verifyTotp(SEED, code, at - 90_000)).toBe(false);
  });

  it('refuses what is not a six-digit code', () => {
    expect(verifyTotp(SEED, '', 59_000)).toBe(false);
    expect(verifyTotp(SEED, '28708', 59_000)).toBe(false);
    expect(verifyTotp(SEED, '2870822', 59_000)).toBe(false);
    expect(verifyTotp(null, '287082', 59_000)).toBe(false);
  });

  it('round-trips base32 without padding', () => {
    for (const text of ['', 'a', 'ab', 'abc', 'abcd', 'abcde', 'the quick brown fox']) {
      expect(base32Decode(base32Encode(Buffer.from(text))).toString()).toBe(text);
    }
  });

  it('writes an otpauth URL an app can read', () => {
    const url = new URL(otpauthUrl(SEED, 'ops@example.com'));
    expect(url.protocol).toBe('otpauth:');
    expect(decodeURIComponent(url.pathname)).toBe('/FleetSight:ops@example.com');
    expect(url.searchParams.get('secret')).toBe(SEED);
    expect(url.searchParams.get('digits')).toBe('6');
    expect(url.searchParams.get('period')).toBe('30');
  });
});
