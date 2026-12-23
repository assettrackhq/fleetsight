// A person's own keys under /v1/auth/keys: minted as the caller, listed and revoked by the caller
// alone, and refused to a session opened for someone else. Through the real app, so the session
// middleware and the contract check are live.
import { Hono } from 'hono';
import { expect, it } from 'vitest';
import type { Vars } from './kit.js';

const ports = await import('../ports/index.js');
const { db } = await import('../db/client.js');
const { audit, user } = await import('../db/schema.js');
const { hashPassword } = await import('../auth/password.js');
const { buildApp } = await import('../app.js');
const { keyCeiling } = await import('../access/apikey.js');
const { limits } = await import('../config/limits.js');

const app = buildApp(ports.deps());
const PASSWORD = 'correct horse battery staple';

async function signIn(id: string, role: 'owner' | 'viewer') {
  await db.insert(user).values({
    id,
    email: `${id}@example.com`,
    name: id,
    role,
    passwordHash: await hashPassword(PASSWORD),
  });
  const res = await app.request('/v1/auth/sign-in', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: `${id}@example.com`, password: PASSWORD }),
  });
  expect(res.status).toBe(200);
  return (res.headers.get('set-cookie') ?? '').split(';')[0] as string;
}

const alice = await signIn('alice', 'viewer');
const bob = await signIn('bob', 'owner');

type Key = { id: string; ownerId: string | null; secret?: string; revokedAt: string | null };

const call = (cookie: string, method: string, path = '/v1/auth/keys', body?: unknown) =>
  app.request(path, {
    method,
    headers: { cookie, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const listed = async (cookie: string) =>
  ((await (await call(cookie, 'GET')).json()) as { keys: Key[] }).keys;

it('mints a key for the caller, shows it to them alone, and lets only them revoke it', async () => {
  const res = await call(alice, 'POST', undefined, { name: 'cli' });
  expect(res.status).toBe(201);
  const made = (await res.json()) as Key;
  expect(made.secret?.startsWith('fsk_')).toBe(true);
  expect(made.ownerId).toBe('alice');

  expect((await listed(alice)).map((k) => k.id)).toEqual([made.id]);
  expect(await listed(bob)).toEqual([]);

  expect((await call(bob, 'DELETE', `/v1/auth/keys/${made.id}`)).status).toBe(404);
  const revoked = await call(alice, 'DELETE', `/v1/auth/keys/${made.id}`);
  expect(revoked.status).toBe(200);
  expect(((await revoked.json()) as Key).revokedAt).not.toBeNull();
  expect(await listed(alice)).toEqual([]);

  const rows = (await db.select().from(audit)).filter((row) => row.target === made.id);
  expect(rows.map((row) => [row.action, (row.detail as { owner?: string }).owner])).toEqual([
    ['keys.mint', 'alice'],
    ['keys.revoke', 'alice'],
  ]);
  expect(JSON.stringify(rows)).not.toContain(made.secret);
});

it('answers every list with the owner’s role as it stands now', async () => {
  const carol = await signIn('carol', 'owner');
  const dana = await signIn('dana', 'owner');
  const made = (await (await call(dana, 'POST', undefined, { name: 'demoted' })).json()) as Key;
  const { eq } = await import('drizzle-orm');
  await db.update(user).set({ role: 'viewer' }).where(eq(user.id, 'dana'));

  type Shown = Key & { role: string; actions: string[] };
  const own = ((await (await call(dana, 'GET')).json()) as { keys: Shown[] }).keys;
  const all = ((await (await call(carol, 'GET', '/v1/keys')).json()) as { keys: Shown[] }).keys;
  for (const shown of [own.find((k) => k.id === made.id), all.find((k) => k.id === made.id)]) {
    expect(shown).toMatchObject({ role: 'viewer', actions: keyCeiling('viewer') });
  }
});

it('refuses a key with no name, or a name past 120 characters', async () => {
  for (const body of [{ name: '   ' }, {}, null, { name: 'x'.repeat(121) }]) {
    expect((await call(alice, 'POST', undefined, body)).status).toBe(400);
  }
});

it('refuses a key once the person holds as many as the install allows, until one is revoked', async () => {
  const erin = await signIn('erin', 'owner');
  const access = limits.access as { keysMost: number };
  const was = access.keysMost;
  access.keysMost = 2;
  try {
    expect((await call(erin, 'POST', undefined, { name: 'one' })).status).toBe(201);
    const second = (await (await call(erin, 'POST', undefined, { name: 'two' })).json()) as Key;
    const refused = await call(erin, 'POST', undefined, { name: 'three' });
    expect(refused.status).toBe(400);
    expect(await refused.json()).toEqual({ error: 'at most 2 API keys: revoke one first' });

    expect((await call(erin, 'DELETE', `/v1/auth/keys/${second.id}`)).status).toBe(200);
    expect((await call(erin, 'POST', undefined, { name: 'three' })).status).toBe(201);
  } finally {
    access.keysMost = was;
  }
});

it('holds the cap when several mints arrive at once', async () => {
  const frank = await signIn('frank', 'owner');
  const access = limits.access as { keysMost: number };
  const was = access.keysMost;
  access.keysMost = 3;
  try {
    const answers = await Promise.all(
      Array.from({ length: 8 }, (_, i) => call(frank, 'POST', undefined, { name: `key-${i}` })),
    );
    expect(answers.map((res) => res.status).sort()).toEqual([
      201, 201, 201, 400, 400, 400, 400, 400,
    ]);
    expect(await listed(frank)).toHaveLength(3);
  } finally {
    access.keysMost = was;
  }
});

it('refuses to mint in a session opened for someone else', async () => {
  const [person] = await db.select().from(user).limit(1);
  if (!person) throw new Error('no user');
  const core = buildApp(ports.deps());
  const edition = new Hono<Vars>()
    .use('/v1/*', async (c, next) => {
      c.set('session', { user: person, org: person.orgId });
      c.set('actingFor', { name: 'Support', until: new Date().toISOString(), readOnly: false });
      await next();
    })
    .route('/', core);
  const res = await edition.request('/v1/auth/keys', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'cli' }),
  });
  expect(res.status).toBe(403);
  expect(await res.json()).toEqual({ error: 'a support session cannot create API keys' });
});
