// A browser subscribes only at a push service, and that write leaves a row naming the person. It is
// woken with a token the service can check against the key it was given, and then asks `latest`
// what to show: the newest card it wants, or an alert push kept after that card landed.
import { createPublicKey, verify } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { afterEach, expect, it, vi } from 'vitest';
import type { User } from '../db/schema.js';
import type { Vars } from './kit.js';

const { PLAIN_NOTIFYING } = await import('@routly/contract');
const { db } = await import('../db/client.js');
const { alertAction, alertFiring, audit, event, pushSubscription, user, vehicle } = await import(
  '../db/schema.js'
);
const { push } = await import('./push.js');
const { push: wake } = await import('../infra/push.js');
const { limits } = await import('../config/limits.js');

const me: User = {
  id: 'u-push',
  email: 'push@example.com',
  name: 'Pusher',
  role: 'operator',
  firstName: '',
  lastName: '',
  passwordHash: '',
  totpSecret: null,
  totpBackupHashes: null,
  appearance: null,
  measurement: null,
  notifying: { ...PLAIN_NOTIFYING, atLeast: 5 },
  alertedUpTo: null,
  criticalUpTo: null,
  createdAt: new Date(0),
  lastSeenAt: null,
};
await db.insert(user).values(me);
await db.insert(vehicle).values({ id: 'v1', ident: 'dev-1', name: 'Van 1' });

const app = new Hono<Vars>();
app.use('*', async (c, next) => {
  c.set('user', me);
  await next();
});
app.route('/', push);

const send = (method: 'PUT' | 'DELETE', endpoint: string) =>
  app.request('/subscription', {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ endpoint }),
  });

const LIVE = 'https://fcm.googleapis.com/fcm/send/live';
const GONE = 'https://updates.push.services.mozilla.com/wpush/v2/gone';

afterEach(() => vi.unstubAllGlobals());

it('leaves an audit row when a browser subscribes and when it unsubscribes', async () => {
  const endpoint = `https://${limits.push.hosts[0]}/send/abc`;
  expect((await send('PUT', endpoint)).status).toBe(200);
  expect((await send('DELETE', endpoint)).status).toBe(200);

  const rows = await db.select().from(audit).where(eq(audit.actorId, 'u-push'));
  expect(rows.map((row) => row.action).sort()).toEqual(['push.subscribe', 'push.unsubscribe']);
});

it('keeps a subscription only at a push service, over https', async () => {
  expect((await send('PUT', 'https://attacker.example/hook')).status).toBe(400);
  expect((await send('PUT', 'http://fcm.googleapis.com/fcm/send/plain')).status).toBe(400);
  expect((await send('PUT', 'https://fcm.googleapis.com.attacker.example/x')).status).toBe(400);
  expect((await send('PUT', LIVE)).status).toBe(200);
  expect((await send('PUT', GONE)).status).toBe(200);
  expect((await db.select().from(pushSubscription)).map((row) => row.endpoint)).toEqual(
    expect.arrayContaining([LIVE, GONE]),
  );
});

it('wakes a browser with a token its key verifies, and says when the service lost it', async () => {
  const { key } = (await (await app.request('/key')).json()) as { key: string };
  const point = Buffer.from(key, 'base64url');
  expect(point).toHaveLength(65);
  const publicKey = createPublicKey({
    key: {
      kty: 'EC',
      crv: 'P-256',
      x: point.subarray(1, 33).toString('base64url'),
      y: point.subarray(33).toString('base64url'),
    },
    format: 'jwk',
  });

  const asked: { url: string; auth: string }[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    asked.push({ url, auth: new Headers(init.headers).get('authorization') ?? '' });
    return new Response(null, { status: url === GONE ? 410 : 201 });
  });

  expect(await wake(LIVE)).toBe('sent');
  expect(await wake(GONE)).toBe('gone');
  const [, token = '', k] = /^vapid t=([^,]+), k=(.+)$/.exec(asked[0]?.auth ?? '') ?? [];
  expect(k).toBe(key);
  const [head, claims, signature] = token.split('.');
  expect(
    verify(
      'sha256',
      Buffer.from(`${head}.${claims}`),
      { key: publicKey, dsaEncoding: 'ieee-p1363' },
      Buffer.from(signature ?? '', 'base64url'),
    ),
  ).toBe(true);
  expect(JSON.parse(Buffer.from(claims ?? '', 'base64url').toString())).toMatchObject({
    aud: new URL(LIVE).origin,
  });
});

it('tells the woken browser the newest alarm its person wants', async () => {
  const at = new Date();
  await db.insert(event).values([
    {
      id: 'e-loud',
      key: 'k1',
      ident: 'dev-1',
      vehicleId: 'v1',
      type: 'rollover',
      severity: 8,
      occurredAt: at,
      receivedAt: at,
      ingestedAt: at,
    },
    {
      id: 'e-mild',
      key: 'k2',
      ident: 'dev-1',
      vehicleId: 'v1',
      type: 'overspeed',
      severity: 2,
      occurredAt: at,
      receivedAt: at,
      ingestedAt: new Date(at.getTime() + 1),
    },
  ]);
  const { alarm } = (await (await app.request('/latest')).json()) as {
    alarm: { id: string } | null;
  };
  expect(alarm?.id).toBe('e-loud');
});

it('tells the woken browser an alert push kept after the card landed, however old its firing', async () => {
  const hourAgo = new Date(Date.now() - 3600_000);
  await db.insert(alertFiring).values({
    id: 'f-late',
    alertName: 'Late one',
    level: 'high',
    vehicleId: 'v1',
    unitName: 'Van 1',
    key: 'alert:x:late',
    at: hourAgo,
    edge: 'start',
    trigger: {},
    status: 'fired',
  });
  const kept = (alarmAt: Date) => ({
    alarm: {
      kind: 'alarm',
      id: null,
      unit: 'Van 1',
      unitId: 'v1',
      groups: [],
      type: 'alert',
      severity: 5,
      at: hourAgo.toISOString(),
      to: ['u-push'],
    },
    alarmAt: alarmAt.toISOString(),
  });
  await db.insert(alertAction).values({
    id: 'a-late',
    firingId: 'f-late',
    index: 0,
    kind: 'push',
    action: { kind: 'push', to: { userIds: ['u-push'], roles: [], groupPeople: false } },
    status: 'done',
    result: kept(new Date()),
  });
  const latest = async () =>
    ((await (await app.request('/latest')).json()) as { alarm: { id: string | null } | null })
      .alarm;
  expect(await latest()).toMatchObject({ id: null, at: hourAgo.toISOString() });

  const [card] = await db.select().from(event).where(eq(event.id, 'e-loud'));
  const landed = card?.ingestedAt?.getTime() ?? 0;
  for (const before of [landed - 1000, landed]) {
    await db
      .update(alertAction)
      .set({ result: kept(new Date(before)) })
      .where(eq(alertAction.id, 'a-late'));
    expect((await latest())?.id).toBe('e-loud');
  }
});
