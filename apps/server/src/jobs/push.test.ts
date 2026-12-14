// A browser is woken only at a push service, with a token the service can check against the key the
// browser was given, and a subscription the service has forgotten is forgotten here too.
import { createPublicKey, verify } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import type { User } from '../db/schema.js';
import type { Vars } from '../routes/kit.js';

const { PLAIN_NOTIFYING } = await import('@fleetsight-core/contract');
const { db } = await import('../db/client.js');
const { alertAction, alertFiring, event, pushSubscription, user, vehicle } = await import(
  '../db/schema.js'
);
const { push } = await import('../routes/push.js');
const { pushAlarm } = await import('./push.js');
const { Hono } = await import('hono');
const { eq } = await import('drizzle-orm');

const owner: User = {
  id: 'u-owner',
  email: 'owner@example.com',
  name: 'Owner',
  role: 'owner',
  passwordHash: '',
  totpSecret: null,
  totpBackupHashes: null,
  appearance: null,
  notifying: { ...PLAIN_NOTIFYING, atLeast: 5 },
  alertedUpTo: null,
  criticalUpTo: null,
  createdAt: new Date(0),
  lastSeenAt: null,
};
await db.insert(user).values(owner);
await db.insert(vehicle).values({ id: 'v1', ident: 'dev-1', name: 'Van 1' });

const app = new Hono<Vars>();
app.use('*', async (c, next) => {
  c.set('user', owner);
  await next();
});
app.route('/push', push);

const subscribe = (endpoint: string) =>
  app.request('/push/subscription', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ endpoint }),
  });

const LIVE = 'https://fcm.googleapis.com/fcm/send/live';
const GONE = 'https://updates.push.services.mozilla.com/wpush/v2/gone';

afterEach(() => vi.unstubAllGlobals());

it('keeps a subscription only at a push service, over https', async () => {
  expect((await subscribe('https://attacker.example/hook')).status).toBe(400);
  expect((await subscribe('http://fcm.googleapis.com/fcm/send/plain')).status).toBe(400);
  expect((await subscribe('https://fcm.googleapis.com.attacker.example/x')).status).toBe(400);
  expect((await subscribe(LIVE)).status).toBe(200);
  expect((await subscribe(GONE)).status).toBe(200);
  expect((await db.select().from(pushSubscription)).map((row) => row.endpoint)).toEqual(
    expect.arrayContaining([LIVE, GONE]),
  );
});

it('wakes each browser with a token its key verifies, and forgets the one the service lost', async () => {
  const { key } = (await (await app.request('/push/key')).json()) as { key: string };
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

  const alarm = {
    kind: 'alarm' as const,
    id: 'e1',
    unit: 'Van 1',
    unitId: 'v1',
    groups: [],
    type: 'rollover',
    severity: 8,
    at: new Date().toISOString(),
  };
  await expect(pushAlarm({ ...alarm, severity: 2 })).resolves.toBe(0);
  expect(asked).toHaveLength(0);

  await expect(pushAlarm(alarm)).resolves.toBe(1);
  expect(asked.map((one) => one.url).sort()).toEqual([LIVE, GONE].sort());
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
    aud: new URL(asked[0]?.url ?? '').origin,
  });
  expect((await db.select().from(pushSubscription)).map((row) => row.endpoint)).toEqual([LIVE]);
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
  const { alarm } = (await (await app.request('/push/latest')).json()) as {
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
      to: ['u-owner'],
    },
    alarmAt: alarmAt.toISOString(),
  });
  await db.insert(alertAction).values({
    id: 'a-late',
    firingId: 'f-late',
    index: 0,
    kind: 'push',
    action: { kind: 'push', to: { userIds: ['u-owner'], roles: [], groupPeople: false } },
    status: 'done',
    result: kept(new Date()),
  });
  const latest = async () =>
    ((await (await app.request('/push/latest')).json()) as { alarm: { id: string | null } | null })
      .alarm;
  expect(await latest()).toMatchObject({ id: null, at: hourAgo.toISOString() });

  const [card] = await db.select().from(event).where(eq(event.id, 'e-loud'));
  const before = new Date((card?.ingestedAt?.getTime() ?? 0) - 1000);
  await db
    .update(alertAction)
    .set({ result: kept(before) })
    .where(eq(alertAction.id, 'a-late'));
  expect((await latest())?.id).toBe('e-loud');
});
