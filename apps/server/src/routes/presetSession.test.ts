// An edition that has already read the session cookie hands it to core, which then takes it as
// given: a preset person is signed in without a cookie, a preset null is signed out with one.
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { expect, it } from 'vitest';
import type { Vars } from './kit.js';

const ports = await import('../ports/index.js');
/// Several organisations and none of the install's own, so an unscoped write has nowhere to land.
ports.install({ ...ports.deps(), org: undefined });
const { buildApp } = await import('../app.js');
const { db } = await import('../db/client.js');
const { acrossOrgs, withOrg } = await import('../db/org.js');
const { audit, organization, user } = await import('../db/schema.js');
const { COOKIE, readSession, startSession } = await import('../auth/session.js');

await acrossOrgs(() =>
  db.insert(organization).values([
    { id: 'acme', name: 'Acme' },
    { id: 'beta', name: 'Beta' },
  ]),
);

const core = buildApp(ports.deps(), (a) => {
  a.get('/v1/extra/who', (c) => c.json({ user: c.get('user')?.id ?? null }));
});
const [someone] = await withOrg('acme', () =>
  db
    .insert(user)
    .values({ id: 'u1', email: 'one@example.com', name: 'One', role: 'viewer', passwordHash: '' })
    .returning(),
);
if (!someone) throw new Error('no user');
const { token } = await withOrg('acme', () => startSession(someone.id));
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

it('signs out a live cookie under a preset null in a multi-org install with no default org', async () => {
  const [other] = await withOrg('beta', () =>
    db
      .insert(user)
      .values({ id: 'u2', email: 'two@example.com', name: 'Two', role: 'viewer', passwordHash: '' })
      .returning(),
  );
  if (!other) throw new Error('no user');
  const { token: fresh } = await withOrg('beta', () => startSession(other.id));
  expect(await readSession(fresh)).not.toBeNull();

  const res = await edition(null).request('/v1/auth/sign-out', {
    method: 'POST',
    headers: { cookie: `${COOKIE}=${fresh}` },
  });
  expect(res.status).toBe(200);
  expect(res.headers.get('set-cookie')).toContain(`${COOKIE}=;`);
  expect(await readSession(fresh)).toBeNull();

  const rows = await acrossOrgs(() =>
    db.select().from(audit).where(eq(audit.action, 'auth.sign-out')),
  );
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    orgId: 'beta',
    actorId: other.id,
    actorName: other.name,
  });
});
