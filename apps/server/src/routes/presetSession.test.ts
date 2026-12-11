// An edition that has already read the session cookie hands it to core, which then takes it as
// given: a preset person is signed in without a cookie, a preset null is signed out with one.
import { Hono } from 'hono';
import { expect, it } from 'vitest';
import type { Vars } from './kit.js';

const { deps } = await import('../ports/index.js');
const { buildApp } = await import('../app.js');
const { db } = await import('../db/client.js');
const { user } = await import('../db/schema.js');
const { COOKIE, startSession } = await import('../auth/session.js');

const core = buildApp(deps(), (a) => {
  a.get('/v1/extra/who', (c) => c.json({ user: c.get('user')?.id ?? null }));
});
const [someone] = await db
  .insert(user)
  .values({ id: 'u1', email: 'one@example.com', name: 'One', role: 'viewer', passwordHash: '' })
  .returning();
if (!someone) throw new Error('no user');
const { token } = await startSession(someone.id);
const cookie = { cookie: `${COOKIE}=${token}` };

const edition = (session: Vars['Variables']['session']) =>
  new Hono<Vars>()
    .use('/v1/*', async (c, next) => {
      c.set('session', session);
      await next();
    })
    .route('/', core);

const who = async (app: Hono<Vars>, headers?: Record<string, string>) => {
  const res = await app.request('/v1/extra/who', { headers });
  return ((await res.json()) as { user: string | null }).user;
};

it('reads the cookie when nobody preset the session', async () => {
  expect(await who(core, cookie)).toBe(someone.id);
});

it('takes a preset person without reading any cookie', async () => {
  expect(await who(edition({ user: someone, org: someone.orgId }))).toBe(someone.id);
});

it('takes a preset null as signed out, cookie or not', async () => {
  expect(await who(edition(null), cookie)).toBe(null);
});
