import { expect, it } from 'vitest';
import type { User } from '../db/schema.js';
import type { Vars } from './kit.js';

const { db } = await import('../db/client.js');
const { sdRequest, user, vehicle } = await import('../db/schema.js');
const { sdQueue } = await import('./sd.js');
const { failPull: fail, finishPull: finish } = await import('../domain/media/index.js');
const { Hono } = await import('hono');

const owner: User = {
  id: 'u1',
  email: 'owner@example.com',
  name: 'Owner',
  role: 'owner',
  passwordHash: '',
  totpSecret: null,
  totpBackupHashes: null,
  appearance: null,
  notifying: null,
  alertedUpTo: null,
  criticalUpTo: null,
  createdAt: new Date(0),
  lastSeenAt: null,
};
const viewer: User = { ...owner, id: 'u2', email: 'v@example.com', name: 'Vee', role: 'viewer' };

await db.insert(user).values([owner, viewer]);
await db.insert(vehicle).values({ id: 'veh1', ident: 'cam-1', name: 'Van Alpha' });

function appFor(who: User) {
  const app = new Hono<Vars>();
  app.use('*', async (c, next) => {
    c.set('user', who);
    await next();
  });
  app.route('/', sdQueue);
  return app;
}

type SdRequestBody = {
  id: string;
  vehicleId: string;
  vehicleName: string;
  channels: number[];
  from: string;
  to: string;
  mode: 'now' | 'when_online';
  quality: 'sd' | 'hd';
  status: 'queued' | 'waiting' | 'running' | 'done' | 'failed';
  progress: number;
  sizeBytes: number;
  mediaIds: string[];
  error: string | null;
  askedBy: string;
  askedAt: string;
};

const FROM = '2026-01-01T00:00:00.000Z';
const TO = '2026-01-01T00:10:00.000Z';

function pull(who: User, body: Record<string, unknown>) {
  return appFor(who).request('/requests', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

it('queues a pull and answers with the window, the channels and who asked', async () => {
  const res = await pull(owner, {
    vehicleId: 'veh1',
    channels: [1, 2],
    from: '2026-05-01T10:00:00.000Z',
    to: '2026-05-01T10:05:00.000Z',
  });
  expect(res.status).toBe(201);

  const body = (await res.json()) as SdRequestBody;
  expect(typeof body.id).toBe('string');
  expect(body.vehicleId).toBe('veh1');
  expect(body.vehicleName).toBe('Van Alpha');
  expect(body.channels).toEqual([1, 2]);
  expect(body.from).toBe('2026-05-01T10:00:00.000Z');
  expect(body.to).toBe('2026-05-01T10:05:00.000Z');
  expect(body.mode).toBe('now');
  expect(body.quality).toBe('sd');
  expect(body.status).toBe('queued');
  expect(body.progress).toBe(0);
  expect(body.mediaIds).toEqual([]);
  expect(body.error).toBeNull();
  expect(body.askedBy).toBe('Owner');
  expect(new Date(body.askedAt).toISOString()).toBe(body.askedAt);
});

it('keeps the quality asked for and refuses one nobody meant', async () => {
  const window = { vehicleId: 'veh1', channels: [1], from: '2026-05-01T10:00:00.000Z' };
  const hd = await pull(owner, { ...window, to: '2026-05-01T10:01:00.000Z', quality: 'hd' });
  expect(((await hd.json()) as SdRequestBody).quality).toBe('hd');
  const odd = await pull(owner, { ...window, to: '2026-05-01T10:01:00.000Z', quality: 'uhd' });
  expect(odd.status).toBe(400);
});

it('refuses a channel of 0, an empty channel list, a backwards window and a seven-hour window', async () => {
  const cases: Array<{ body: Record<string, unknown>; error: string }> = [
    {
      body: { vehicleId: 'veh1', channels: [0], from: FROM, to: TO },
      error: 'a channel is a number from 1 to 16',
    },
    {
      body: { vehicleId: 'veh1', channels: [], from: FROM, to: TO },
      error: 'a channel is a number from 1 to 16',
    },
    {
      body: {
        vehicleId: 'veh1',
        channels: [1],
        from: '2026-05-02T02:00:00.000Z',
        to: '2026-05-02T01:00:00.000Z',
      },
      error: 'a window: from before to',
    },
    {
      body: {
        vehicleId: 'veh1',
        channels: [1],
        from: '2026-05-02T00:00:00.000Z',
        to: '2026-05-02T00:05:01.000Z',
      },
      error: 'five minutes at the most in one pull',
    },
  ];

  for (const one of cases) {
    const res = await pull(owner, one.body);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: one.error });
  }
});

it('refuses a viewer with 403 and names the action', async () => {
  const res = await pull(viewer, { vehicleId: 'veh1', channels: [1], from: FROM, to: TO });
  expect(res.status).toBe(403);
  expect(await res.json()).toEqual({ error: 'not allowed: sd.request' });
});

it('lists newest first with the vehicle name on each row', async () => {
  await db.insert(sdRequest).values([
    {
      id: 'list-old',
      vehicleId: 'veh1',
      channels: [1],
      from: new Date(FROM),
      to: new Date(TO),
      mediaIds: [],
      askedAt: new Date('2026-04-01T00:00:00.000Z'),
    },
    {
      id: 'list-new',
      vehicleId: 'veh1',
      channels: [2],
      from: new Date(FROM),
      to: new Date(TO),
      mediaIds: [],
      askedAt: new Date('2026-04-02T00:00:00.000Z'),
    },
  ]);

  const res = await appFor(owner).request('/requests');
  expect(res.status).toBe(200);

  const body = (await res.json()) as { requests: SdRequestBody[] };
  const ids = body.requests.map((row) => row.id);
  expect(ids.indexOf('list-new')).toBeLessThan(ids.indexOf('list-old'));
  expect(body.requests.find((row) => row.id === 'list-new')?.vehicleName).toBe('Van Alpha');
  expect(body.requests.length).toBeLessThanOrEqual(100);
});

it('retries only a failed request: a queued one is 409, a missing one 404, and a retry clears the error and the attempts', async () => {
  await db.insert(sdRequest).values([
    {
      id: 'retry-failed',
      vehicleId: 'veh1',
      channels: [1],
      from: new Date(FROM),
      to: new Date(TO),
      mediaIds: [],
      status: 'failed',
      error: 'camera offline',
      attempts: 3,
      sentAt: new Date('2026-05-03T00:00:00.000Z'),
    },
    {
      id: 'retry-queued',
      vehicleId: 'veh1',
      channels: [1],
      from: new Date(FROM),
      to: new Date(TO),
      mediaIds: [],
      status: 'queued',
    },
  ]);

  const missing = await appFor(owner).request('/requests/nope/retry', { method: 'POST' });
  expect(missing.status).toBe(404);

  const queued = await appFor(owner).request('/requests/retry-queued/retry', { method: 'POST' });
  expect(queued.status).toBe(409);
  expect(await queued.json()).toEqual({ error: 'that one has not failed' });

  const retried = await appFor(owner).request('/requests/retry-failed/retry', { method: 'POST' });
  expect(retried.status).toBe(200);

  const body = (await retried.json()) as SdRequestBody;
  expect(body.status).toBe('queued');
  expect(body.error).toBeNull();

  const saved = (await db.select().from(sdRequest)).find((row) => row.id === 'retry-failed');
  expect(saved?.attempts).toBe(0);
  expect(saved?.error).toBeNull();
  expect(saved?.sentAt).toBeNull();
});

it('will not drop a running request, and drops a failed one', async () => {
  await db.insert(sdRequest).values([
    {
      id: 'drop-running',
      vehicleId: 'veh1',
      channels: [1],
      from: new Date(FROM),
      to: new Date(TO),
      mediaIds: [],
      status: 'running',
    },
    {
      id: 'drop-failed',
      vehicleId: 'veh1',
      channels: [1],
      from: new Date(FROM),
      to: new Date(TO),
      mediaIds: [],
      status: 'failed',
      error: 'the camera never sent it',
    },
  ]);

  const running = await appFor(owner).request('/requests/drop-running', { method: 'DELETE' });
  expect(running.status).toBe(409);
  expect(await running.json()).toEqual({ error: 'the camera is sending it' });

  const gone = await appFor(owner).request('/requests/drop-failed', { method: 'DELETE' });
  expect(gone.status).toBe(200);
  expect(await gone.json()).toEqual({ ok: true });
  expect((await db.select().from(sdRequest)).some((row) => row.id === 'drop-failed')).toBe(false);
});

it('finish marks a running row done with its media ids, and takes late files into a failed one', async () => {
  await db.insert(sdRequest).values([
    {
      id: 'finish-running',
      vehicleId: 'veh1',
      channels: [1],
      from: new Date(FROM),
      to: new Date(TO),
      mediaIds: [],
      status: 'running',
      sentAt: new Date(),
    },
    {
      id: 'finish-failed',
      vehicleId: 'veh1',
      channels: [1],
      from: new Date(FROM),
      to: new Date(TO),
      mediaIds: [],
      status: 'failed',
      error: 'the camera said no',
    },
  ]);

  await finish('finish-running', ['media-1', 'media-2'], 4321);
  await finish('finish-failed', ['media-3'], 999);

  const rows = await db.select().from(sdRequest);
  const done = rows.find((row) => row.id === 'finish-running');
  expect(done?.status).toBe('done');
  expect(done?.progress).toBe(1);
  expect(done?.mediaIds).toEqual(['media-1', 'media-2']);
  expect(done?.sizeBytes).toBe(4321);

  const late = rows.find((row) => row.id === 'finish-failed');
  expect(late?.status).toBe('done');
  expect(late?.error).toBeNull();
  expect(late?.mediaIds).toEqual(['media-3']);
  expect(late?.sizeBytes).toBe(999);
});

it('fail marks a running row failed with the message and leaves an already failed one alone', async () => {
  await db.insert(sdRequest).values([
    {
      id: 'fail-running',
      vehicleId: 'veh1',
      channels: [1],
      from: new Date(FROM),
      to: new Date(TO),
      mediaIds: [],
      status: 'running',
      sentAt: new Date(),
    },
    {
      id: 'fail-already',
      vehicleId: 'veh1',
      channels: [1],
      from: new Date(FROM),
      to: new Date(TO),
      mediaIds: [],
      status: 'failed',
      error: 'earlier',
    },
  ]);

  await fail('fail-running', 'the copy was cut short');
  await fail('fail-already', 'late');

  const rows = await db.select().from(sdRequest);
  expect(rows.find((row) => row.id === 'fail-running')?.status).toBe('failed');
  expect(rows.find((row) => row.id === 'fail-running')?.error).toBe('the copy was cut short');
  expect(rows.find((row) => row.id === 'fail-already')?.error).toBe('earlier');
});
