// Who am I, and the look I keep. The password and second-step calls are covered by the CLI and the
// 2FA tests; what is new here is that a reader's look survives a sign-out and refuses nonsense.

import {
  type Appearance,
  type Me,
  type Measurement,
  type Notifying,
  PLAIN_APPEARANCE,
  PLAIN_MEASUREMENT,
  PLAIN_NOTIFYING,
} from '@routly/contract';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { expect, it } from 'vitest';
import type { User } from '../db/schema.js';
import type { Vars } from './kit.js';

// Read the proxy's hop as the caller, so the rate-limit test does not share one empty test address.
process.env.FS_TRUSTED_PROXIES = '1';

const { db } = await import('../db/client.js');
const { audit, user } = await import('../db/schema.js');
const { hashPassword } = await import('../auth/password.js');
const { deps } = await import('../ports/index.js');
const { buildApp } = await import('../app.js');

const PASSWORD = 'a password long enough';

const owner: User = {
  id: 'u-owner',
  email: 'owner@example.com',
  name: 'Olga Owner',
  role: 'owner',
  firstName: '',
  lastName: '',
  passwordHash: await hashPassword(PASSWORD),
  totpSecret: null,
  totpBackupHashes: null,
  signInVersion: 1,
  appearance: null,
  measurement: null,
  timezone: null,
  notifying: null,
  createdAt: new Date(0),
  lastSeenAt: null,
};

await db.insert(user).values(owner);

const app = buildApp(deps());

async function signIn() {
  const res = await app.request('/v1/auth/sign-in', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: owner.email, password: PASSWORD }),
  });
  const cookie = res.headers.get('set-cookie');
  if (!cookie) throw new Error('sign-in set no cookie');
  return cookie;
}

const meOf = async (cookie: string) =>
  (await (await app.request('/v1/auth/me', { headers: { cookie } })).json()) as Me;

const signOut = (cookie: string) =>
  app.request('/v1/auth/sign-out', { method: 'POST', headers: { cookie } });

const auditIds = async () => (await db.select({ id: audit.id }).from(audit)).map((r) => r.id);

const newAuditRows = async (before: string[]) => {
  const kept = new Set(before);
  return (await db.select().from(audit)).filter((row) => !kept.has(row.id));
};

const deeds = (rows: { action: string; actorId: string | null; actorName: string }[]) =>
  rows.map(({ action, actorId, actorName }) => ({ action, actorId, actorName }));

const put = (cookie: string, body: unknown) =>
  app.request('/v1/auth/appearance', {
    method: 'PUT',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify(body),
  });

it('records a successful sign-in for the person who signed in', async () => {
  const before = await auditIds();
  await signIn();
  expect(deeds(await newAuditRows(before))).toEqual([
    { action: 'auth.sign-in', actorId: owner.id, actorName: owner.name },
  ]);
});

it('records a sign-out for the person whose session ended, and none for a dead cookie', async () => {
  const cookie = await signIn();
  const before = await auditIds();
  expect((await signOut(cookie)).status).toBe(200);
  expect(deeds(await newAuditRows(before))).toEqual([
    { action: 'auth.sign-out', actorId: owner.id, actorName: owner.name },
  ]);

  const dead = await auditIds();
  expect((await signOut(cookie)).status).toBe(200);
  expect(await newAuditRows(dead)).toEqual([]);
});

it('says nobody has saved a look yet', async () => {
  const cookie = await signIn();
  const me = await meOf(cookie);
  expect(me.appearance).toBeNull();
});

it('keeps a look and hands it back with the person', async () => {
  const cookie = await signIn();
  const look: Appearance = { ...PLAIN_APPEARANCE, theme: 'dark', accent: 'teal', scale: 'large' };

  expect((await put(cookie, look)).status).toBe(200);

  const me = await meOf(cookie);
  expect(me.appearance).toEqual(look);
});

it('refuses a look it cannot read, and keeps the one already saved', async () => {
  const cookie = await signIn();
  await put(cookie, { ...PLAIN_APPEARANCE, accent: 'teal' });

  expect((await put(cookie, { theme: 'dark' })).status).toBe(400);
  expect((await put(cookie, { ...PLAIN_APPEARANCE, accent: 'hot pink' })).status).toBe(400);

  const me = await meOf(cookie);
  expect(me.appearance?.accent).toBe('teal');
});

it('reads a look saved before the chart style existed, and leaves its dropped field behind', async () => {
  const cookie = await signIn();
  const { style: _, ...before } = { ...PLAIN_APPEARANCE, accent: 'teal' as const };
  await db
    .update(user)
    .set({ appearance: { ...before, fill: 'pips' } as unknown as Appearance })
    .where(eq(user.id, owner.id));

  const me = await meOf(cookie);
  expect(me.appearance).toEqual({ ...PLAIN_APPEARANCE, accent: 'teal' });
});

const putMeasurement = (cookie: string, body: unknown) =>
  app.request('/v1/auth/measurement', {
    method: 'PUT',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify(body),
  });

it('reads the plain metric units until a person picks others, and keeps the pick', async () => {
  const cookie = await signIn();
  expect((await meOf(cookie)).measurement).toEqual(PLAIN_MEASUREMENT);

  const mine: Measurement = { speed: 'mph', distance: 'mi', volume: 'gal', temperature: 'f' };
  expect((await putMeasurement(cookie, mine)).status).toBe(200);
  expect((await meOf(cookie)).measurement).toEqual(mine);

  expect((await putMeasurement(cookie, { ...mine, speed: 'warp' })).status).toBe(400);
  expect((await putMeasurement(cookie, { speed: 'mph' })).status).toBe(400);
  expect((await meOf(cookie)).measurement).toEqual(mine);
});

it('reads a stored measurement missing fields as the defaults for those fields', async () => {
  const cookie = await signIn();
  await db
    .update(user)
    .set({ measurement: { speed: 'mph', distance: 'mi' } })
    .where(eq(user.id, owner.id));

  const me = await meOf(cookie);
  expect(me.measurement).toEqual({
    speed: 'mph',
    distance: 'mi',
    volume: 'l',
    temperature: 'c',
  });
});

const putNotifying = (cookie: string, body: unknown) =>
  app.request('/v1/auth/notifying', {
    method: 'PUT',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify(body),
  });

it('keeps where somebody wants their alarms, and refuses a bar outside the scale', async () => {
  const cookie = await signIn();
  const want: Notifying = {
    ...PLAIN_NOTIFYING,
    atLeast: 4,
    types: ['harsh_brake'],
  };

  expect((await putNotifying(cookie, want)).status).toBe(200);
  expect((await meOf(cookie)).notifying).toEqual(want);

  expect((await putNotifying(cookie, { ...PLAIN_NOTIFYING, atLeast: 11 })).status).toBe(400);
  expect((await putNotifying(cookie, { ...PLAIN_NOTIFYING, mail: 'digest' })).status).toBe(400);
  expect((await putNotifying(cookie, { atLeast: 2 })).status).toBe(400);
  expect((await meOf(cookie)).notifying?.atLeast).toBe(4);
});

it('refuses quiet hours in a zone nobody keeps, and drops a mute that has ended', async () => {
  const cookie = await signIn();
  const quiet = { from: '22:00', to: '07:00', zone: 'Europe/Warsaw', letCritical: true };
  const lasting = { unitId: null, type: 'overspeed', until: null };
  const ended = { unitId: 'v1', type: null, until: new Date(Date.now() - 1000).toISOString() };

  expect(
    (await putNotifying(cookie, { ...PLAIN_NOTIFYING, quiet: { ...quiet, zone: 'Mars/Olympus' } }))
      .status,
  ).toBe(400);
  expect(
    (await putNotifying(cookie, { ...PLAIN_NOTIFYING, quiet, mutes: [lasting, ended] })).status,
  ).toBe(200);
  const saved = (await meOf(cookie)).notifying;
  expect(saved?.quiet).toEqual(quiet);
  expect(saved?.mutes).toEqual([lasting]);
});

it('records each accepted preference change with the person as target', async () => {
  const cookie = await signIn();
  const look: Appearance = { ...PLAIN_APPEARANCE, theme: 'dark' };
  const mine: Measurement = { speed: 'mph', distance: 'mi', volume: 'gal', temperature: 'f' };
  const want: Notifying = { ...PLAIN_NOTIFYING, atLeast: 4 };
  const before = await auditIds();

  expect((await put(cookie, look)).status).toBe(200);
  expect((await putMeasurement(cookie, mine)).status).toBe(200);
  expect((await putNotifying(cookie, want)).status).toBe(200);
  expect((await put(cookie, { theme: 'dark' })).status).toBe(400);

  const added = await newAuditRows(before);
  expect(added).toHaveLength(3);
  expect(added.map(({ action, actorId, target }) => ({ action, actorId, target }))).toEqual(
    expect.arrayContaining([
      { action: 'users.appearance', actorId: owner.id, target: owner.id },
      { action: 'users.measurement', actorId: owner.id, target: owner.id },
      { action: 'users.notifying', actorId: owner.id, target: owner.id },
    ]),
  );
});

it('caps password checks from one address even when every try names another account', async () => {
  const { limits } = await import('../config/limits.js');
  const headers = { 'content-type': 'application/json', 'x-forwarded-for': '192.0.2.44' };
  const tryAnother = (index: number) =>
    app.request('/v1/auth/sign-in', {
      method: 'POST',
      headers,
      body: JSON.stringify({ email: `unknown-${index}@example.com`, password: 'not the password' }),
    });
  for (let index = 0; index < limits.access.signInStarts; index += 1) {
    expect((await tryAnother(index)).status).toBe(401);
  }
  const held = await tryAnother(limits.access.signInStarts);
  expect(held.status).toBe(429);
  expect(Number(held.headers.get('retry-after'))).toBeGreaterThan(0);

  /// Another address can still try its own password.
  expect(await signIn()).toBeTruthy();
});

it('checks one password at a time for an address, and turns a burst away', async () => {
  /// All at once, each with a wrong password: the count of failures is read before any is noted,
  /// so without one turn at a time the whole burst would be checked inside a single allowance.
  const tries = await Promise.all(
    Array.from({ length: 8 }, () =>
      app.request('/v1/auth/sign-in', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: owner.email, password: 'not the password' }),
      }),
    ),
  );
  const statuses = tries.map((res) => res.status).sort();
  expect(statuses.filter((status) => status === 401)).toHaveLength(1);
  expect(statuses.filter((status) => status === 429)).toHaveLength(7);
});

it('says whose session this is only when an edition in front of core has said so', async () => {
  const cookie = await signIn();
  expect((await meOf(cookie)).actingFor).toBeUndefined();

  const acting = { name: 'Ivan Integrator', until: '2026-12-10T12:00:00.000Z', readOnly: true };
  const edition = new Hono<Vars>();
  edition.use('/v1/*', async (c, next) => {
    c.set('actingFor', acting);
    await next();
  });
  edition.route('/', app);
  const res = await edition.request('/v1/auth/me', { headers: { cookie } });
  const me = (await res.json()) as Me;
  expect(me.name).toBe(owner.name);
  expect(me.actingFor).toEqual(acting);
});

const putProfile = (cookie: string | null, body: unknown) =>
  app.request('/v1/auth/profile', {
    method: 'PUT',
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });

it('keeps a person own first and last name, trimmed, and says it with the whole name', async () => {
  const cookie = await signIn();
  const res = await putProfile(cookie, { firstName: ' Ada ', lastName: 'Lovelace' });

  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({
    firstName: 'Ada',
    lastName: 'Lovelace',
    name: 'Ada Lovelace',
  });
  expect(await meOf(cookie)).toMatchObject({ firstName: 'Ada', name: 'Ada Lovelace' });

  const rows = await db.select().from(audit).where(eq(audit.action, 'users.update'));
  expect(rows.some((r) => r.target === owner.id)).toBe(true);
});

it('keeps a one-word name: an empty last name leaves the first name as the whole name', async () => {
  const cookie = await signIn();
  const res = await putProfile(cookie, { firstName: 'Anna', lastName: '' });
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ firstName: 'Anna', lastName: '', name: 'Anna' });
});

it('refuses an empty first name and one past 100 characters', async () => {
  const cookie = await signIn();
  expect((await putProfile(cookie, { firstName: ' ', lastName: 'L' })).status).toBe(400);
  expect((await putProfile(cookie, { firstName: 'a'.repeat(101), lastName: 'L' })).status).toBe(
    400,
  );
});

it('asks for a session before it renames anybody', async () => {
  expect((await putProfile(null, { firstName: 'Ada', lastName: 'L' })).status).toBe(401);
});
