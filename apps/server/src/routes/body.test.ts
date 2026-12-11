// A body that is not the object a route expects — null, a list, a number, or the right keys with
// the wrong types — is refused like an empty form and never reaches a 500.
import { ROUTES } from '@fleetsight-core/contract';
import { expect, it, vi } from 'vitest';

process.env.FS_CONSOLE_URL = 'https://fleet.example.com';
vi.mock('../infra/mail.js', () => ({ mailConfigured: () => true, sendMail: async () => true }));

const ports = await import('../ports/index.js');
const { db } = await import('../db/client.js');
const { user } = await import('../db/schema.js');
const { hashPassword } = await import('../auth/password.js');
const { buildApp } = await import('../app.js');

const app = buildApp(ports.deps());
const PASSWORD = 'correct horse battery staple';

await db.insert(user).values({
  id: 'b-owner',
  email: 'b-owner@example.com',
  name: 'b-owner',
  role: 'owner',
  passwordHash: await hashPassword(PASSWORD),
});
const signed = await app.request('/v1/auth/sign-in', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: 'b-owner@example.com', password: PASSWORD }),
});
const cookie = (signed.headers.get('set-cookie') ?? '').split(';')[0] as string;

const FIELDS = [
  'email',
  'password',
  'token',
  'name',
  'code',
  'current',
  'next',
  'role',
  'body',
  'begin',
  'client',
  'deviceCode',
  'title',
  'reason',
  'endpoint',
  'tiles',
  'spec',
  'unitIds',
  'rows',
  'visibility',
  'purpose',
  'ids',
  'days',
  'channel',
  'actions',
  'expiresAt',
  'card',
  'brand',
];

const bodies: unknown[] = [
  null,
  [],
  5,
  'text',
  Object.fromEntries(FIELDS.map((key) => [key, 5])),
  Object.fromEntries(FIELDS.map((key) => [key, {}])),
  Object.fromEntries(FIELDS.map((key) => [key, [1]])),
  Object.fromEntries(FIELDS.map((key) => [key, null])),
];

const SKIP = [/\/sign-out$/, /\/ingest/, /\/mcp$/];
const rows = ROUTES.filter(
  (route) =>
    ['post', 'put', 'patch'].includes(route.method) && !SKIP.some((one) => one.test(route.path)),
);

it('refuses a body of the wrong shape on every writing route without a 500', async () => {
  const failed: string[] = [];
  for (const route of rows) {
    const path = `${route.path.replace(/\{[^}]+\}/g, 'x')}`;
    for (const body of bodies) {
      for (const as of [cookie, '']) {
        const res = await Promise.resolve(
          app.request(path, {
            method: route.method.toUpperCase(),
            headers: { 'content-type': 'application/json', ...(as ? { cookie: as } : {}) },
            body: JSON.stringify(body),
          }),
        ).catch((err: Error) => {
          /// The contract check throws on a status the table does not name, and a 500 is never named.
          const crashed = /answered 5\d\d/.test(err.message);
          return new Response(null, { status: crashed ? 500 : 400 });
        });
        if (res.status === 500) {
          failed.push(
            `${route.method} ${route.path} ${as ? 'owner' : 'anon'} ${JSON.stringify(body).slice(0, 40)} -> ${res.status}`,
          );
        }
      }
    }
  }
  expect(failed).toEqual([]);
}, 120_000);
