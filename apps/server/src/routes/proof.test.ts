// Calls that ask a signed-in person to prove it is them again: a borrowed session must not be able
// to guess the password or a code at the speed the network allows.
import { expect, it } from 'vitest';

const { db } = await import('../db/client.js');
const { user } = await import('../db/schema.js');
const { hashPassword } = await import('../auth/password.js');
const { limits } = await import('../config/limits.js');
const { deps } = await import('../ports/index.js');
const { buildApp } = await import('../app.js');

const PASSWORD = 'a password long enough';
const NEXT = 'another password long enough';

const people = ['u-pass', 'u-start', 'u-off', 'u-clear'].map((id) => ({
  id,
  email: `${id}@example.com`,
  name: id,
  role: 'owner' as const,
  passwordHash: '',
}));
for (const person of people) {
  person.passwordHash = await hashPassword(PASSWORD);
  await db.insert(user).values(person);
}

const app = buildApp(deps());

async function signIn(email: string) {
  const res = await app.request('/v1/auth/sign-in', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  return res.headers.get('set-cookie') ?? '';
}

const post = (cookie: string, path: string, body: unknown) =>
  app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify(body),
  });

/// A run of wrong answers, then the right one: the right one must be turned away as well.
async function guessThenKnow(
  path: string,
  email: string,
  wrong: (i: number) => unknown,
  right: unknown,
) {
  const cookie = await signIn(email);
  for (let i = 0; i <= limits.access.attempts; i++) {
    expect((await post(cookie, path, wrong(i))).status).toBe(401);
  }
  const held = await post(cookie, path, right);
  expect(held.status).toBe(429);
  expect(Number(held.headers.get('retry-after'))).toBeGreaterThan(0);
}

it('turns away the right current password once enough wrong ones were tried', async () => {
  await guessThenKnow(
    '/v1/auth/password',
    'u-pass@example.com',
    (i) => ({ current: `wrong-${i}`, next: NEXT }),
    { current: PASSWORD, next: NEXT },
  );
});

it('turns away the right password at two-step setup once enough wrong ones were tried', async () => {
  await guessThenKnow(
    '/v1/auth/2fa/start',
    'u-start@example.com',
    (i) => ({ password: `wrong-${i}` }),
    {
      password: PASSWORD,
    },
  );
});

it('turns away wrong codes and passwords at two-step removal from one shared count', async () => {
  await guessThenKnow('/v1/auth/2fa/off', 'u-off@example.com', (i) => ({ code: `00000${i}` }), {
    password: PASSWORD,
  });
});

it('forgets the misses after a right answer', async () => {
  const cookie = await signIn('u-clear@example.com');
  const wrongOnes = async (n: number) => {
    for (let i = 0; i < n; i++) {
      expect(
        (await post(cookie, '/v1/auth/password', { current: 'nope', next: NEXT })).status,
      ).toBe(401);
    }
  };
  await wrongOnes(limits.access.attempts - 1);
  const changed = await post(cookie, '/v1/auth/password', { current: PASSWORD, next: NEXT });
  expect(changed.status).toBe(200);
  await wrongOnes(limits.access.attempts - 1);
}, 30_000);
