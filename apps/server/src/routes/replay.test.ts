// A code that signed somebody in, or switched something off, is spent: a second call with the same
// code is refused whichever call it goes to.
import { createHmac } from 'node:crypto';
import { expect, it } from 'vitest';

const { db } = await import('../db/client.js');
const { user } = await import('../db/schema.js');
const { hashPassword } = await import('../auth/password.js');
const { base32Decode } = await import('../infra/totp.js');
const { deps } = await import('../ports/index.js');
const { buildApp } = await import('../app.js');

const PASSWORD = 'a password long enough';
const SECRET = 'JBSWY3DPEHPK3PXP';

function codeAt(step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac('sha1', base32Decode(SECRET)).update(counter).digest();
  const offset = digest[digest.length - 1]! & 0x0f;
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

await db.insert(user).values({
  id: 'u-replay',
  email: 'u-replay@example.com',
  name: 'Replay',
  role: 'owner',
  passwordHash: await hashPassword(PASSWORD),
  totpSecret: SECRET,
});

const app = buildApp(deps());
const post = (path: string, body: unknown, cookie = '') =>
  app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify(body),
  });

it('refuses to switch two-step off with the code that signed in a moment ago', async () => {
  const step = Math.floor(Date.now() / 30_000);
  const code = codeAt(step);
  const signed = await post('/v1/auth/sign-in', {
    email: 'u-replay@example.com',
    password: PASSWORD,
    code,
  });
  expect(signed.status).toBe(200);
  const cookie = (signed.headers.get('set-cookie') ?? '').split(';')[0] as string;

  expect((await post('/v1/auth/2fa/off', { code }, cookie)).status).toBe(401);
  /// The neighbouring step is a different code, and the one a drifting phone may show.
  expect((await post('/v1/auth/2fa/off', { code: codeAt(step + 1) }, cookie)).status).toBe(200);
});
