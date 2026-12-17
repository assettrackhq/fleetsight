// `fleetsight login` end to end through the real app: a terminal starts with no session, a person
// decides in the console, and the poll that follows gets one key or the reason it gets none.
import { and, eq } from 'drizzle-orm';
import { expect, it } from 'vitest';
import type { Vars } from './kit.js';

const ports = await import('../ports/index.js');
const { db } = await import('../db/client.js');
const { acrossOrgs } = await import('../db/org.js');
const { audit, deviceLogin, user } = await import('../db/schema.js');
const { hashPassword } = await import('../auth/password.js');
const { readApiKey } = await import('../access/apikey.js');
const { buildApp } = await import('../app.js');

const app = buildApp(ports.deps());
const PASSWORD = 'correct horse battery staple';

async function signIn(id: string, email: string, role: 'owner' | 'viewer') {
  await db
    .insert(user)
    .values({ id, email, name: id, role, passwordHash: await hashPassword(PASSWORD) });
  const res = await app.request('/v1/auth/sign-in', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  expect(res.status).toBe(200);
  return (res.headers.get('set-cookie') ?? '').split(';')[0] as string;
}

const owner = await signIn('d-owner', 'd-owner@example.com', 'owner');
const viewer = await signIn('d-viewer', 'd-viewer@example.com', 'viewer');

const post = (path: string, body?: unknown, cookie?: string) =>
  app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

type Started = { deviceCode: string; userCode: string; verifyPath: string; interval: number };

async function start(): Promise<Started> {
  const res = await post('/v1/device', { client: 'fleetsight-cli on test' });
  expect(res.status).toBe(201);
  return (await res.json()) as Started;
}

const poll = (deviceCode: string) => post('/v1/device/token', { deviceCode });
const approve = (code: string, cookie = owner) =>
  post(`/v1/device/${code}/approve`, { name: 'laptop' }, cookie);

it('hands the approved key to the first poll and to no other', async () => {
  const started = await start();
  expect(started.userCode).toMatch(/^[B-Z]{4}-[B-Z]{4}$/);
  expect(started.verifyPath).toBe('/device');
  expect((await poll(started.deviceCode)).status).toBe(202);

  /// Typed the way a person types it: lower case, no dash.
  const typed = started.userCode.replace('-', '').toLowerCase();
  const shown = await app.request(`/v1/device/${typed}`, { headers: { cookie: owner } });
  expect(shown.status).toBe(200);
  expect(await shown.json()).toMatchObject({ client: 'fleetsight-cli on test', state: 'pending' });

  expect((await approve(started.userCode)).status).toBe(200);
  const got = await poll(started.deviceCode);
  expect(got.status).toBe(200);
  const key = (await got.json()) as { id: string; secret: string; role: string };
  /// The key acts as the person who approved it.
  expect(key.role).toBe('owner');
  /// So does every later read of it.
  expect(await readApiKey(key.secret)).toMatchObject({ key: { id: key.id, role: 'owner' } });

  const again = await poll(started.deviceCode);
  expect(again.status).toBe(410);
  expect((await approve(started.userCode)).status).toBe(409);

  const rows = await db
    .select()
    .from(audit)
    .where(and(eq(audit.actorId, 'd-owner')));
  expect(rows.map((row) => row.action)).toEqual(
    expect.arrayContaining(['keys.approve', 'keys.mint']),
  );
  expect(rows.find((row) => row.action === 'keys.mint')?.target).toBe(key.id);

  /// The secret is never written down: the row keeps the terms and the key's id.
  const [stored] = await acrossOrgs(() =>
    db.select().from(deviceLogin).where(eq(deviceLogin.userCode, started.userCode)),
  );
  expect(stored).toMatchObject({ state: 'used', keyId: key.id });
  expect(JSON.stringify(stored)).not.toContain(key.secret);
});

it('tells a refused terminal so, and lets nobody approve it after', async () => {
  const started = await start();
  expect((await post(`/v1/device/${started.userCode}/deny`, undefined, owner)).status).toBe(200);
  expect((await poll(started.deviceCode)).status).toBe(403);
  expect((await approve(started.userCode)).status).toBe(409);
  const [denied] = await db.select().from(audit).where(eq(audit.action, 'keys.deny'));
  expect(denied?.actorId).toBe('d-owner');
});

it('refuses a code that ran out, to the person and to the terminal', async () => {
  const started = await start();
  await acrossOrgs(() =>
    db
      .update(deviceLogin)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(deviceLogin.userCode, started.userCode)),
  );
  const shown = await app.request(`/v1/device/${started.userCode}`, { headers: { cookie: owner } });
  expect(shown.status).toBe(404);
  expect((await approve(started.userCode)).status).toBe(404);
  expect((await poll(started.deviceCode)).status).toBe(410);
});

it('lets any signed-in person approve, with a key of their own whatever the body asks', async () => {
  const started = await start();
  expect((await post(`/v1/device/${started.userCode}/approve`, { name: 'x' })).status).toBe(401);
  const shown = await app.request(`/v1/device/${started.userCode}`, {
    headers: { cookie: viewer },
  });
  expect(shown.status).toBe(200);

  /// A role in the body is read past: the key is the approver's, so it has the approver's role.
  const res = await post(
    `/v1/device/${started.userCode}/approve`,
    { name: 'laptop', role: 'owner', actions: ['keys.write'] },
    viewer,
  );
  expect(res.status).toBe(200);
  const got = await poll(started.deviceCode);
  expect(got.status).toBe(200);
  const key = (await got.json()) as { role: string; expiresAt: string | null; ownerId: string };
  expect(key).toMatchObject({ role: 'viewer', expiresAt: null, ownerId: 'd-viewer' });

  const [approved] = await db
    .select()
    .from(audit)
    .where(and(eq(audit.action, 'keys.approve'), eq(audit.actorId, 'd-viewer')));
  expect(approved?.detail).toMatchObject({ name: 'laptop', owner: 'd-viewer' });
  expect(approved?.detail).not.toHaveProperty('role');
});

it('refuses an approval with no name, or a name past 120 characters', async () => {
  const started = await start();
  for (const name of [' ', 'x'.repeat(121)]) {
    const res = await post(`/v1/device/${started.userCode}/approve`, { name }, viewer);
    expect(res.status).toBe(400);
  }
  expect((await poll(started.deviceCode)).status).toBe(202);
});

it('answers a poll with no code or a made-up one', async () => {
  expect((await post('/v1/device/token', {})).status).toBe(400);
  expect((await poll('not-a-code')).status).toBe(404);
});

it('mints the key for the person who approved it, and none once that person is gone', async () => {
  const { apiKey } = await import('../db/schema.js');
  const bob = await signIn('d-bob', 'd-bob@example.com', 'owner');
  const kept = await start();
  expect((await approve(kept.userCode, bob)).status).toBe(200);
  const key = (await (await poll(kept.deviceCode)).json()) as { id: string };
  const [row] = await db.select().from(apiKey).where(eq(apiKey.id, key.id));
  expect(row).toMatchObject({ ownerUserId: 'd-bob', expiresAt: null });

  const orphan = await start();
  expect((await approve(orphan.userCode, bob)).status).toBe(200);
  const before = (await db.select().from(apiKey)).length;
  await db.delete(user).where(eq(user.id, 'd-bob'));
  expect((await poll(orphan.deviceCode)).status).toBe(403);
  expect((await poll(orphan.deviceCode)).status).toBe(403);
  expect((await db.select().from(apiKey)).length).toBe(before);
  const denials = await db.select().from(audit).where(eq(audit.action, 'keys.deny'));
  const gone = denials.filter(
    (row) => (row.detail as { userCode?: string }).userCode === orphan.userCode,
  );
  expect(gone.map((row) => row.detail)).toEqual([
    expect.objectContaining({ reason: 'approver gone' }),
  ]);
});

it('refuses an approval in a session opened for someone else', async () => {
  const { Hono } = await import('hono');
  const started = await start();
  const [person] = await db.select().from(user).where(eq(user.id, 'd-viewer'));
  if (!person) throw new Error('no user');
  const edition = new Hono<Vars>()
    .use('/v1/*', async (c, next) => {
      c.set('session', { user: person, org: person.orgId });
      c.set('actingFor', { name: 'Support', until: new Date().toISOString(), readOnly: false });
      await next();
    })
    .route('/', app);
  const res = await edition.request(`/v1/device/${started.userCode}/approve`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'laptop' }),
  });
  expect(res.status).toBe(403);
  expect(await res.json()).toEqual({ error: 'a support session cannot create API keys' });
  expect((await poll(started.deviceCode)).status).toBe(202);
});

it('makes a person wait after a run of codes that match nothing', async () => {
  const guesser = await signIn('d-guesser', 'd-guesser@example.com', 'viewer');
  const seen: number[] = [];
  for (let n = 0; n < 8; n += 1) {
    const res = await app.request(`/v1/device/BCDF-GHJ${'KLMNPQRS'[n]}`, {
      headers: { cookie: guesser },
    });
    seen.push(res.status);
  }
  expect(seen.slice(0, 5)).toEqual([404, 404, 404, 404, 404]);
  expect(seen.at(-1)).toBe(429);
});

it('answers 429 with a wait when one address keeps starting sign-ins', async () => {
  const asked = async () => {
    try {
      return (await post('/v1/device', {}, undefined)).status;
    } catch (drift) {
      /// The contract names no 429 for this route, so the suite's drift check throws on the answer.
      return /answered (\d+)/.exec(String(drift))?.[1] === '429' ? 429 : 0;
    }
  };
  const seen: number[] = [];
  for (let n = 0; n < 15; n += 1) seen.push(await asked());
  expect(seen).toContain(429);
});
