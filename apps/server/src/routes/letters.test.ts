// The letters block over the whole app, where every answer is held to the contract: an install that
// stored templates the contract does not have still answers, and a request with one is refused.
import { DEFAULT_LETTERS } from '@routly/contract';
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
await db.insert(setting).values({
  key: 'letters',
  value: {
    singleSubject: 'Alarm on {unit}',
    digestBody: 'Tonight: {events}',
    more: 'and {count} more',
    digest: { enabled: false, button: true },
    singleButton: 'Look',
  },
});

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

it('answers the settings of an install that stored retired templates', async () => {
  const res = await send('GET', '/v1/settings', undefined, cookie);
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({
    letters: { ...DEFAULT_LETTERS, singleButton: 'Look' },
  });
});

it('refuses a retired template by name and changes nothing', async () => {
  const before = await stored();
  for (const [key, value] of [
    ['singleSubject', 'Alarm'],
    ['digestBody', 'Tonight'],
    ['line', '{time}'],
    ['single', { button: false }],
    ['digest', { enabled: true }],
  ] as const) {
    const res = await send('PUT', '/v1/settings', { letters: { [key]: value } }, cookie);
    expect(res.status, key).toBe(400);
    expect(await res.json()).toEqual({ error: `letters has no ${key}` });
  }
  expect(await stored()).toEqual(before);
});

it('drops the retired templates with the next save', async () => {
  const res = await send('PUT', '/v1/settings', { letters: { singleButton: 'See it' } }, cookie);
  expect(res.status).toBe(200);
  expect(await stored()).toEqual({ singleButton: 'See it' });
});
