// The settings as a whole app answers them once the letter texts are gone: a stored row of them is
// ignored rather than an error, a body that still carries them is ignored like any unknown key, and
// the settings answer keeps only the mail field the console reads.
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

const { db } = await import('../db/client.js');
const { setting, user } = await import('../db/schema.js');
const { hashPassword } = await import('../auth/password.js');
const { deps } = await import('../ports/index.js');
const { buildApp } = await import('../app.js');

const PASSWORD = 'a password long enough';
await db.insert(user).values({
  id: 'u1',
  email: 'owner@example.com',
  name: 'Olga Owner',
  role: 'owner',
  passwordHash: await hashPassword(PASSWORD),
});
const LETTERS = {
  singleButton: 'Look',
  sender: { name: 'Old Sender', replyTo: 'old@example.test', signature: 'Old signature' },
  names: { phone_use: 'Custom phone' },
};
await db.insert(setting).values({ key: 'letters', value: LETTERS });

const app = buildApp(deps());
const send = (method: string, path: string, body?: unknown, cookie = '') =>
  app.request(path, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const signIn = { email: 'owner@example.com', password: PASSWORD };
const cookie = (await send('POST', '/v1/auth/sign-in', signIn)).headers
  .get('set-cookie')!
  .split(';')[0]!;

const stored = async () =>
  (await db.select().from(setting).where(eq(setting.key, 'letters')))[0]?.value;

it('loads the settings with a stored letters row, ignoring it and keeping only the mail field used', async () => {
  const res = await send('GET', '/v1/settings', undefined, cookie);
  expect(res.status).toBe(200);
  const body = (await res.json()) as Record<string, unknown>;
  expect(body).not.toHaveProperty('letters');
  expect(body).toHaveProperty('mail.configured');
  expect(Object.keys(body.mail as object)).toEqual(['configured']);
});

it('ignores letters in a settings write the way it ignores any other unknown key', async () => {
  const before = await stored();
  const letters = await send(
    'PUT',
    '/v1/settings',
    { letters: { singleButton: 'See it' } },
    cookie,
  );
  expect(letters.status).toBe(200);
  expect(await letters.json()).not.toHaveProperty('letters');
  expect(await stored()).toEqual(before);

  const unknown = await send('PUT', '/v1/settings', { distance: 'mi' }, cookie);
  expect(unknown.status).toBe(200);
  expect(await unknown.json()).not.toHaveProperty('distance');
  expect(await stored()).toEqual(before);
});
