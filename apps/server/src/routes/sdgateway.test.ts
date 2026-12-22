import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';
import type { User } from '../db/schema.js';
import type { Vars } from './kit.js';

/// Set before the env module is read: the routes refuse everything with 503 without it, which is
/// what the other SD test file exercises.
process.env.FS_GATEWAY_URL = 'http://gateway.test';

const { db } = await import('../db/client.js');
const { sdRequest, user, vehicle } = await import('../db/schema.js');
const { sdCard, sdQueue } = await import('./sd.js');
const { dispatchPulls: dispatch } = await import('../domain/media/index.js');
const { failedOnCamera, finishPull: finish } = await import('../domain/media/index.js');
const { Hono } = await import('hono');

const owner: User = {
  id: 'u1',
  email: 'owner@example.com',
  name: 'Owner',
  role: 'owner',
  firstName: '',
  lastName: '',
  passwordHash: '',
  totpSecret: null,
  totpBackupHashes: null,
  appearance: null,
  measurement: null,
  notifying: null,
  alertedUpTo: null,
  criticalUpTo: null,
  createdAt: new Date(0),
  lastSeenAt: null,
};
const viewer: User = { ...owner, id: 'u2', email: 'v@example.com', name: 'Vee', role: 'viewer' };

await db.insert(user).values([owner, viewer]);
await db.insert(vehicle).values([
  { id: 'veh1', ident: 'cam-1', name: 'Van Alpha' },
  { id: 'veh2', ident: 'cam-2', name: 'Van Beta' },
  { id: 'veh3', ident: 'cam-3', name: 'Van Gamma' },
  { id: 'veh4', ident: 'cam-4', name: 'Van Delta' },
]);

function appFor(who: User) {
  const app = new Hono<Vars>();
  app.use('*', (c, next) => {
    c.set('user', who);
    return next();
  });
  app.route('/vehicles', sdCard);
  app.route('/sd', sdQueue);
  return app;
}

/// What the gateway answered and what it was asked, so a test can prove the pull carried the
/// camera's ident rather than the vehicle's id. `null` stands for a gateway nobody can reach.
type Answer = Response | null;
const asked: Array<{ url: string; body: Record<string, unknown> }> = [];
let gateway: (url: string) => Answer = () => null;

global.fetch = (async (...args: Parameters<typeof fetch>) => {
  const [input, init] = args;
  const url = String(input);
  asked.push({
    url,
    body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {},
  });
  const made = gateway(url);
  if (!made) throw new Error('gateway unreachable');
  return made;
}) as typeof fetch;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const WINDOW = { from: '2026-05-01T10:00:00.000Z', to: '2026-05-01T10:05:00.000Z' };

async function queued(
  id: string,
  vehicleId: string,
  patch: Partial<typeof sdRequest.$inferInsert> = {},
) {
  await db.insert(sdRequest).values({
    id,
    vehicleId,
    channels: [1],
    from: new Date(WINDOW.from),
    to: new Date(WINDOW.to),
    mediaIds: [],
    askedAt: new Date('2026-05-01T11:00:00.000Z'),
    ...patch,
  });
}

const row = async (id: string) =>
  (await db.select().from(sdRequest).where(eq(sdRequest.id, id)))[0];

it('reads the card for a window and drops a clip it could not render', async () => {
  gateway = () =>
    json({
      resources: [
        { channel: 1, from: WINDOW.from, to: WINDOW.to, sizeBytes: 12 },
        { channel: 'two', from: WINDOW.from, to: WINDOW.to, sizeBytes: 12 },
        { channel: 2, from: WINDOW.from, to: WINDOW.to, sizeBytes: 34 },
      ],
    });
  asked.length = 0;

  const res = await appFor(owner).request(`/vehicles/veh1/sd?from=${WINDOW.from}&to=${WINDOW.to}`);
  expect(res.status).toBe(200);
  const body = (await res.json()) as { clips: Array<{ channel: number }> };
  expect(body.clips.map((clip) => clip.channel)).toEqual([1, 2]);

  /// The camera is asked by its ident: the gateway has never heard of a vehicle id.
  expect(asked[0]?.url).toBe('http://gateway.test/v1/devices/cam-1/sd/list');
  expect(asked[0]?.body).toEqual({ channel: 0, ...WINDOW });
});

it('reads an offline camera as offline, and quotes any other refusal by its sentence', async () => {
  gateway = () =>
    json({ error: 'camera is not connected', code: 'not_connected', ident: 'cam-1' }, 409);
  const away = await appFor(owner).request(`/vehicles/veh1/sd?from=${WINDOW.from}&to=${WINDOW.to}`);
  expect(away.status).toBe(200);
  expect(await away.json()).toEqual({ clips: [], offline: true });

  gateway = () => json({ error: 'card busy', code: 'refused', ident: 'cam-1' }, 502);
  const busy = await appFor(owner).request(`/vehicles/veh1/sd?from=${WINDOW.from}&to=${WINDOW.to}`);
  expect(busy.status).toBe(502);
  expect(await busy.json()).toEqual({ error: 'card busy' });
});

it('refuses a card read with no window and one for a vehicle nobody has', async () => {
  gateway = () => json({ resources: [] });

  const noWindow = await appFor(owner).request('/vehicles/veh1/sd');
  expect(noWindow.status).toBe(400);
  expect(await noWindow.json()).toEqual({ error: 'a window: from and to' });

  const noVehicle = await appFor(owner).request(
    `/vehicles/nope/sd?from=${WINDOW.from}&to=${WINDOW.to}`,
  );
  expect(noVehicle.status).toBe(404);
  expect(await noVehicle.json()).toEqual({ error: 'no such vehicle' });
});

it('quotes a gateway that said no, and never hands its page to the console', async () => {
  gateway = () =>
    new Response('<h1>no such device</h1>', {
      status: 404,
      headers: { 'content-type': 'text/html' },
    });

  const said = await appFor(owner).request(`/vehicles/veh1/sd?from=${WINDOW.from}&to=${WINDOW.to}`);
  /// Not the gateway's 404 and not its HTML: the vehicle exists here, so the console is told the
  /// gateway refused, in the one shape it parses.
  expect(said.status).toBe(502);
  expect(said.headers.get('content-type')).toContain('application/json');
  expect(await said.json()).toEqual({ error: '<h1>no such device</h1>' });

  gateway = () => null;
  const down = await appFor(owner).request(`/vehicles/veh1/sd?from=${WINDOW.from}&to=${WINDOW.to}`);
  expect(down.status).toBe(502);
  expect(await down.json()).toEqual({ error: 'gateway unreachable' });
});

it('tells one camera one pull at a time, and the next one once the first is in', async () => {
  await db.delete(sdRequest);
  await queued('p1', 'veh1', { askedAt: new Date('2026-05-01T11:00:00.000Z') });
  await queued('p2', 'veh1', { askedAt: new Date('2026-05-01T11:01:00.000Z') });
  gateway = () => json({ ok: true });

  const first = await dispatch(new Date('2026-05-01T12:00:00.000Z'));
  expect(first.told).toBe(1);
  expect((await row('p1'))?.status).toBe('running');
  expect((await row('p2'))?.status).toBe('queued');

  /// Still the same camera: nothing moves until the one it is sending is accounted for.
  const again = await dispatch(new Date('2026-05-01T12:01:00.000Z'));
  expect(again.told).toBe(0);

  await finish('p1', ['m1'], 500);
  const third = await dispatch(new Date('2026-05-01T12:02:00.000Z'));
  expect(third.told).toBe(1);
  expect((await row('p2'))?.status).toBe('running');
});

it('fails a pull the gateway refused at once, and keeps a pull waiting on a gateway that is down', async () => {
  await db.delete(sdRequest);
  await queued('refused', 'veh2');
  gateway = () => json({ error: 'that window is on no card', code: 'invalid' }, 400);

  await dispatch(new Date('2026-05-01T12:00:00.000Z'));
  /// A refusal is not unreachability: telling it four more times collects the same answer.
  expect((await row('refused'))?.status).toBe('failed');
  expect((await row('refused'))?.error).toBe('that window is on no card');

  /// The gateway being down says nothing about the camera: no try is spent, and the pull is bounded
  /// by its own deadline instead.
  await db.delete(sdRequest);
  await queued('away', 'veh3', { askedAt: new Date('2026-05-01T12:00:00.000Z') });
  gateway = () => null;

  for (let turn = 1; turn <= 8; turn += 1) {
    await dispatch(new Date(`2026-05-01T12:0${turn % 5}:00.000Z`));
    expect((await row('away'))?.status).toBe('queued');
    expect((await row('away'))?.attempts).toBe(0);
    expect((await row('away'))?.error).toBe('the gateway is unreachable');
  }

  gateway = () => new Response('boom', { status: 503 });
  await dispatch(new Date('2026-05-01T12:04:00.000Z'));
  expect((await row('away'))?.attempts).toBe(0);

  const last = await dispatch(new Date('2026-05-01T12:06:00.000Z'));
  expect(last.failed).toBe(1);
  expect((await row('away'))?.status).toBe('failed');
  expect((await row('away'))?.error).toBe('the gateway is unreachable');
});

it('counts only a camera that is away against a now pull, and fails it after its tries', async () => {
  await db.delete(sdRequest);
  await queued('absent', 'veh3');
  gateway = () =>
    json({ error: 'camera is not connected', code: 'not_connected', ident: 'cam-3' }, 409);

  for (let turn = 1; turn <= 4; turn += 1) {
    await dispatch(new Date(`2026-05-01T12:0${turn}:00.000Z`));
    expect((await row('absent'))?.status).toBe('queued');
    expect((await row('absent'))?.attempts).toBe(turn);
  }

  const last = await dispatch(new Date('2026-05-01T12:05:00.000Z'));
  expect(last.failed).toBe(1);
  expect((await row('absent'))?.status).toBe('failed');
  expect((await row('absent'))?.error).toBe('camera offline');
});

/// What one telling does to a now pull, by the gateway's answer: a status, its code, then the
/// row's status, its tries and its error after one run.
const TOLD: Array<[number, string | undefined, string, number, string]> = [
  [409, 'busy', 'queued', 1, 'card busy'],
  [502, 'refused', 'queued', 1, 'camera refused'],
  [404, 'not_found', 'failed', 0, 'nothing for that window'],
  [503, 'unavailable', 'failed', 0, 'no media server'],
  [504, 'no_answer', 'queued', 0, 'the gateway is unreachable'],
  [401, 'unauthorized', 'queued', 0, 'the gateway is unreachable'],
  [400, undefined, 'failed', 0, 'proxy said no'],
  [502, undefined, 'queued', 0, 'the gateway is unreachable'],
];

it.each(TOLD)(
  'reads a %i %s as a pull %s after %i tries',
  async (status, code, after, tries, why) => {
    await db.delete(sdRequest);
    await queued('told', 'veh2', { askedAt: new Date('2026-05-01T12:00:00.000Z') });
    gateway = () => json(code ? { error: why, code } : { error: why }, status);

    await dispatch(new Date('2026-05-01T12:01:00.000Z'));
    const told = await row('told');
    expect(told?.status).toBe(after);
    expect(told?.attempts).toBe(tries);
    expect(told?.error).toBe(why);
  },
);

it('lets a link pull wait for a parked camera and gives up on it after a day', async () => {
  await db.delete(sdRequest);
  await queued('link', 'veh4', {
    mode: 'when_online',
    askedAt: new Date('2026-05-01T11:00:00.000Z'),
  });
  gateway = () => null;

  await dispatch(new Date('2026-05-01T12:00:00.000Z'));
  expect((await row('link'))?.status).toBe('waiting');
  expect((await row('link'))?.error).toBe('waiting for the camera');

  /// A waiting pull is told again every run, so the clock is the only thing that ends it.
  await dispatch(new Date('2026-05-01T20:00:00.000Z'));
  expect((await row('link'))?.status).toBe('waiting');
  expect((await row('link'))?.attempts).toBe(0);

  await dispatch(new Date('2026-05-02T12:00:00.000Z'));
  expect((await row('link'))?.status).toBe('failed');
  expect((await row('link'))?.error).toBe('the camera never came back');
});

it('stops a camera that took the order and never sent it from holding its own queue', async () => {
  await db.delete(sdRequest);
  await queued('overdue', 'veh1', {
    status: 'running',
    attempts: 5,
    sentAt: new Date('2026-05-01T12:00:00.000Z'),
  });
  /// No send time at all: whoever set it running recorded nothing, so it can only be overdue.
  await queued('nowhen', 'veh2', { status: 'running', attempts: 5 });
  gateway = () => json({ ok: true });

  const done = await dispatch(new Date('2026-05-01T12:31:00.000Z'));
  expect(done.failed).toBe(2);
  expect((await row('overdue'))?.error).toBe('the camera never sent it');
  expect((await row('nowhen'))?.status).toBe('failed');
});

it('asks again for a now pull the camera took and never sent, until its tries are spent', async () => {
  await db.delete(sdRequest);
  await queued('asleep', 'veh1', {
    status: 'running',
    attempts: 1,
    sentAt: new Date('2026-05-01T12:00:00.000Z'),
  });
  const told: string[] = [];
  gateway = (url) => {
    told.push(url);
    return json({ ok: true });
  };

  const done = await dispatch(new Date('2026-05-01T12:31:00.000Z'));
  expect(done.failed).toBe(0);
  expect(told).toHaveLength(1);
  expect((await row('asleep'))?.status).toBe('running');
  expect((await row('asleep'))?.attempts).toBe(2);
});

it('gives a link pull the camera took as long as a now pull, then lets it wait again', async () => {
  await db.delete(sdRequest);
  const sent = { status: 'running' as const, sentAt: new Date('2026-05-01T12:00:00.000Z') };
  await queued('took', 'veh1', { ...sent, mode: 'when_online' });
  await queued('behind', 'veh1', { askedAt: new Date('2026-05-01T12:01:00.000Z') });
  await queued('stale', 'veh2', {
    ...sent,
    mode: 'when_online',
    askedAt: new Date('2026-04-30T11:00:00.000Z'),
  });
  gateway = () => json({ ok: true });

  await dispatch(new Date('2026-05-01T12:11:00.000Z'));
  expect((await row('took'))?.status).toBe('waiting');
  expect((await row('behind'))?.status).toBe('running');
  expect((await row('stale'))?.status).toBe('failed');
  expect((await row('stale'))?.error).toBe('the camera never came back');
});

it('adds the files of a second batch to the pull they answer, late ones included', async () => {
  await db.delete(sdRequest);
  await queued('arriving', 'veh1', {
    status: 'running',
    sentAt: new Date('2026-05-01T12:00:00.000Z'),
  });
  await queued('untouched', 'veh2');

  await finish('arriving', ['m1', 'm2'], 1_000);
  await finish('arriving', ['m2', 'm3'], 500);
  expect((await row('arriving'))?.status).toBe('done');
  expect((await row('arriving'))?.mediaIds).toEqual(['m1', 'm2', 'm3']);
  expect((await row('arriving'))?.sizeBytes).toBe(1_500);
  expect((await row('arriving'))?.progress).toBe(1);

  /// The sweep already gave up on this one, or put it back; the camera sent it after all.
  await finish('untouched', ['m9'], 9);
  expect((await row('untouched'))?.status).toBe('done');
  expect((await row('untouched'))?.mediaIds).toEqual(['m9']);

  await queued('late', 'veh3', { status: 'failed', error: 'the camera never sent it' });
  await finish('late', ['m7'], 70);
  expect((await row('late'))?.status).toBe('done');
  expect((await row('late'))?.error).toBeNull();
  expect((await row('late'))?.sizeBytes).toBe(70);

  await finish('nobody-asked', ['m8'], 8);
  expect(await row('nobody-asked')).toBeUndefined();
});

it('keeps every batch that lands together', async () => {
  await db.delete(sdRequest);
  await queued('together', 'veh1', { status: 'running' });
  await Promise.all([
    finish('together', ['a', 'b'], 10),
    finish('together', ['b', 'c'], 20),
    finish('together', ['d'], 30),
  ]);
  const done = await row('together');
  expect([...(done?.mediaIds ?? [])].sort()).toEqual(['a', 'b', 'c', 'd']);
  expect(done?.sizeBytes).toBe(60);
});

it('takes the same channel once, five minutes exactly, and refuses a mode nobody meant', async () => {
  const send = (body: Record<string, unknown>) =>
    appFor(owner).request('/sd/requests', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  const twice = await send({ vehicleId: 'veh1', channels: [2, 2, 1], ...WINDOW });
  expect(twice.status).toBe(201);
  expect(((await twice.json()) as { channels: number[] }).channels).toEqual([1, 2]);

  const five = await send({
    vehicleId: 'veh1',
    channels: [1],
    from: '2026-05-02T00:00:00.000Z',
    to: '2026-05-02T00:05:00.000Z',
  });
  expect(five.status).toBe(201);

  const instant = await send({
    vehicleId: 'veh1',
    channels: [1],
    from: WINDOW.from,
    to: WINDOW.from,
  });
  expect(instant.status).toBe(400);
  expect(await instant.json()).toEqual({ error: 'a window: from before to' });

  const typo = await send({ vehicleId: 'veh1', channels: [1], ...WINDOW, mode: 'whenOnline' });
  expect(typo.status).toBe(400);
  expect(await typo.json()).toEqual({ error: 'a mode: now or when_online' });
});

it('answers a repeated request for a window already on its way with that pull', async () => {
  await db.delete(sdRequest);
  const send = (body: Record<string, unknown>) =>
    appFor(owner).request('/sd/requests', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  const ask = { vehicleId: 'veh2', channels: [2, 1], ...WINDOW };

  const first = (await (await send(ask)).json()) as { id: string };
  const again = (await (await send({ ...ask, channels: [1, 2] })).json()) as { id: string };
  expect(again.id).toBe(first.id);
  expect((await db.select().from(sdRequest)).length).toBe(1);

  const both = await Promise.all([
    send({ ...ask, channels: [3] }),
    send({ ...ask, channels: [3] }),
  ]);
  const ids = await Promise.all(both.map(async (r) => ((await r.json()) as { id: string }).id));
  expect(ids[0]).toBe(ids[1]);

  expect(((await (await send({ ...ask, quality: 'hd' })).json()) as { id: string }).id).not.toBe(
    first.id,
  );

  await db.update(sdRequest).set({ status: 'failed' }).where(eq(sdRequest.id, first.id));
  const retried = (await (await send(ask)).json()) as { id: string };
  expect(retried.id).not.toBe(first.id);
});

it('does not let a viewer retry or delete somebody elses pull', async () => {
  await db.delete(sdRequest);
  await queued('theirs', 'veh1', { status: 'failed', error: 'camera offline' });

  const retry = await appFor(viewer).request('/sd/requests/theirs/retry', { method: 'POST' });
  expect(retry.status).toBe(403);
  expect(await retry.json()).toEqual({ error: 'not allowed: sd.request' });

  const drop = await appFor(viewer).request('/sd/requests/theirs', { method: 'DELETE' });
  expect(drop.status).toBe(403);
  expect((await row('theirs'))?.status).toBe('failed');
});

it('sends a pull of two channels as one order per channel', async () => {
  await db.delete(sdRequest);
  await queued('two', 'veh1', { channels: [1, 2] });
  /// The gateway answers an order with the command it sent, not an `ok` flag.
  gateway = () => json({ command: '0x9206', seq: 7 });
  asked.length = 0;

  const first = await dispatch(new Date('2026-05-01T12:00:00.000Z'));
  expect(first.told).toBe(1);
  expect(asked[0]?.url).toBe('http://gateway.test/v1/devices/cam-1/playback');
  expect(asked[0]?.body).toMatchObject({
    requestId: 'two',
    channel: 1,
    stream: 'sub',
    record: true,
  });
  expect(await row('two')).toMatchObject({ status: 'running', channels: [1] });
  const rest = (await db.select().from(sdRequest)).filter((r) => r.id !== 'two');
  expect(rest).toHaveLength(1);
  expect(rest[0]).toMatchObject({ status: 'queued', channels: [2], vehicleId: 'veh1' });

  await failedOnCamera('two', 1);
  expect(await row('two')).toMatchObject({
    status: 'failed',
    error: 'the camera could not send it',
  });

  asked.length = 0;
  await dispatch(new Date('2026-05-01T12:01:00.000Z'));
  expect(asked[0]?.body).toMatchObject({ requestId: rest[0]?.id, channel: 2 });
});
