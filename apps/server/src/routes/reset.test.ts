// A forgotten password: the letter goes only to an address that signs in, its link points at the
// configured console whatever Host the request named, and the token works once.

import { beforeEach, expect, it, vi } from 'vitest';
import type { Letter } from '../infra/mail.js';

process.env.FS_CONSOLE_URL = 'https://fleet.example.com';

const mail = vi.hoisted(() => ({ on: true, sent: [] as Letter[] }));
const gate = vi.hoisted(() => ({ open: Promise.resolve() as Promise<void> }));
vi.mock('../access/reset.js', async (original) => {
  const real = await original<typeof import('../access/reset.js')>();
  return {
    ...real,
    makeReset: async (id: string, email: string) => {
      await gate.open;
      return real.makeReset(id, email);
    },
  };
});
vi.mock('../infra/mail.js', () => ({
  mailConfigured: () => mail.on,
  sendMail: async (letter: Letter) => {
    mail.sent.push(letter);
    return true;
  },
}));

const { db } = await import('../db/client.js');
const { user } = await import('../db/schema.js');
const { hashPassword } = await import('../auth/password.js');
const { deps } = await import('../ports/index.js');
const { buildApp } = await import('../app.js');
const { backgroundSettled } = await import('../infra/background.js');

const OLD = 'the password I forgot';
const NEW = 'a brand new password';
const EMAIL = 'driver@example.com';

await db.insert(user).values({
  id: 'u-1',
  email: EMAIL,
  name: 'Dana',
  role: 'viewer',
  passwordHash: await hashPassword(OLD),
});

await db.insert(user).values({
  id: 'u-2',
  email: 'flooded@example.com',
  name: 'Fay',
  role: 'viewer',
  passwordHash: await hashPassword(OLD),
});

const app = buildApp(deps());

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });

const tokenIn = (letter: Letter) => {
  const link = /https?:\/\/\S+\/reset\/\S+/.exec(letter.text)?.[0] ?? '';
  return { link, token: link.split('/reset/')[1] ?? '' };
};

beforeEach(() => {
  mail.on = true;
  mail.sent.length = 0;
});

it('answers alike for a known and an unknown address, and writes only to the known one', async () => {
  const known = await post('/v1/auth/forgot', { email: ` ${EMAIL.toUpperCase()} ` });
  const unknown = await post('/v1/auth/forgot', { email: 'nobody@example.com' });
  expect([known.status, unknown.status]).toEqual([200, 200]);
  expect(await known.json()).toEqual(await unknown.json());
  await backgroundSettled();
  expect(mail.sent.map((letter) => letter.to)).toEqual([EMAIL]);
});

it('links to the configured console, not to the Host the request named', async () => {
  await post('/v1/auth/forgot', { email: EMAIL }, { host: 'evil.example.net' });
  await backgroundSettled();
  expect(mail.sent).toHaveLength(1);
  expect(tokenIn(mail.sent[0]!).link).toMatch(/^https:\/\/fleet\.example\.com\/reset\/[\w-]{43}$/);
});

it('sets the password once, ends the old sessions, and keeps only the newest letter working', async () => {
  const signedIn = await post('/v1/auth/sign-in', { email: EMAIL, password: OLD });
  const cookie = signedIn.headers.get('set-cookie') ?? '';

  await post('/v1/auth/forgot', { email: EMAIL });
  await backgroundSettled();
  expect(mail.sent).toHaveLength(1);
  await post('/v1/auth/forgot', { email: EMAIL });
  await backgroundSettled();
  expect(mail.sent).toHaveLength(2);
  const [first, second] = mail.sent.map((letter) => tokenIn(letter).token);

  expect((await post('/v1/auth/reset', { token: first, password: NEW })).status).toBe(400);
  expect((await post('/v1/auth/reset', { token: second, password: 'short' })).status).toBe(400);
  expect((await post('/v1/auth/reset', { token: second, password: NEW })).status).toBe(200);
  expect((await post('/v1/auth/reset', { token: second, password: NEW })).status).toBe(400);

  expect((await app.request('/v1/auth/me', { headers: { cookie } })).status).toBe(401);
  expect((await post('/v1/auth/sign-in', { email: EMAIL, password: OLD })).status).toBe(401);
  expect((await post('/v1/auth/sign-in', { email: EMAIL, password: NEW })).status).toBe(200);
});

it('says so when the install sends no mail', async () => {
  mail.on = false;
  expect((await post('/v1/auth/forgot', { email: EMAIL })).status).toBe(503);
  expect(mail.sent).toEqual([]);
});

it('answers before the account-specific work is done, so its duration says nothing about the address', async () => {
  let release = () => {};
  gate.open = new Promise<void>((resolve) => {
    release = resolve;
  });
  try {
    // The answer has left without waiting for the gated letter; a handler that awaited it would
    // never answer and this test would time out.
    expect((await post('/v1/auth/forgot', { email: EMAIL })).status).toBe(200);
    expect(mail.sent).toHaveLength(0);
  } finally {
    release();
    gate.open = Promise.resolve();
  }
  await backgroundSettled();
  expect(mail.sent.map((letter) => letter.to)).toEqual([EMAIL]);
});

it('lets one address have only so many letters, and answers alike all the while', async () => {
  const { limits } = await import('../config/limits.js');
  const asked = limits.access.attempts;
  const answers: string[] = [];
  for (let i = 0; i < asked + 4; i++) {
    const res = await post('/v1/auth/forgot', { email: 'flooded@example.com' });
    answers.push(`${res.status} ${await res.text()}`);
    await backgroundSettled();
    expect(mail.sent.length).toBeGreaterThanOrEqual(Math.min(i + 1, asked));
  }
  const unknown = await post('/v1/auth/forgot', { email: 'nobody-at-all@example.com' });
  expect(new Set([...answers, `${unknown.status} ${await unknown.text()}`]).size).toBe(1);
  await backgroundSettled();
  expect(mail.sent).toHaveLength(asked);
});
