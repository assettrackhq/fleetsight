// Playback's two asks of a card: a still at one second, kept once fetched and filed as a photo, and a pull that is also
// a card on the board, which takes the pulled files as its clips.
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';
import type { User } from '../db/schema.js';
import type { Vars } from './kit.js';

process.env.FS_GATEWAY_URL = 'http://gateway.test';

const { db } = await import('../db/client.js');
const { event, eventComment, media, sdRequest, user, vehicle } = await import('../db/schema.js');
const { sdCard, sdQueue } = await import('./sd.js');
const { finishPull: finish } = await import('../domain/media/index.js');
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
await db.insert(vehicle).values({ id: 'veh1', ident: 'cam-1', name: 'Van Alpha' });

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

const asked: Array<{ url: string; body: Record<string, unknown> }> = [];
let gateway: () => Response | null = () => null;
global.fetch = (async (...args: Parameters<typeof fetch>) => {
  const [input, init] = args;
  asked.push({ url: String(input), body: init?.body ? JSON.parse(String(init.body)) : {} });
  const made = gateway();
  if (!made) throw new Error('gateway unreachable');
  return made;
}) as typeof fetch;

const AT = '2026-12-08T11:30:05.400Z';

it('asks the gateway for a second once and keeps the picture', async () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 1, 2, 0xff, 0xd9]);
  gateway = () => new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } });
  asked.length = 0;

  const first = await appFor(viewer).request(`/vehicles/veh1/frame?channel=1&at=${AT}`);
  expect(first.status).toBe(200);
  expect(first.headers.get('content-type')).toBe('image/jpeg');
  expect(new Uint8Array(await first.arrayBuffer())).toEqual(jpeg);
  expect(asked).toHaveLength(1);
  expect(asked[0]?.url).toBe('http://gateway.test/v1/devices/cam-1/frame');
  // The second, not the millisecond: two cursors in one second are one picture.
  expect(asked[0]?.body).toEqual({ channel: 1, at: '2026-12-08T11:30:05.000Z' });

  gateway = () => null;
  const again = await appFor(viewer).request(`/vehicles/veh1/frame?channel=1&at=${AT}`);
  expect(again.status).toBe(200);
  expect(asked).toHaveLength(1);
  // One photo in the unit's media at its second, however often it is shown.
  const photos = await db.select().from(media).where(eq(media.kind, 'photo'));
  expect(photos).toHaveLength(1);
  expect(photos[0]).toMatchObject({
    vehicleId: 'veh1',
    channel: 1,
    status: 'ready',
    contentType: 'image/jpeg',
    storageKey: 'frames/veh1/1/1796729405.jpg',
    startedAt: new Date('2026-12-08T11:30:05.000Z'),
  });
  expect(photos[0]?.storyKey).toBe(photos[0]?.id);
});

it('says why there is no picture', async () => {
  const at = '2026-12-08T11:31:00Z';
  const status = async (answer: () => Response | null) => {
    gateway = answer;
    return (await appFor(viewer).request(`/vehicles/veh1/frame?channel=1&at=${at}`)).status;
  };
  const refuse = (status: number, code: string, error: string) => () =>
    Response.json({ error, code }, { status });
  expect(await status(refuse(409, 'not_connected', 'camera not connected'))).toBe(409);
  expect(await status(refuse(404, 'not_found', 'no picture came for that moment'))).toBe(404);
  expect(await status(refuse(429, 'busy', 'a still is already coming'))).toBe(429);
  expect(await status(() => null)).toBe(502);
  expect((await appFor(viewer).request('/vehicles/veh1/frame?channel=1')).status).toBe(400);
  expect((await appFor(viewer).request(`/vehicles/nope/frame?channel=1&at=${at}`)).status).toBe(
    404,
  );
});

it('makes a card with its note beside the pull, and files what arrives on it', async () => {
  const res = await appFor(owner).request('/sd/requests', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      vehicleId: 'veh1',
      channels: [1],
      from: '2026-12-08T11:29:50Z',
      to: '2026-12-08T11:30:20Z',
      card: { at: '2026-12-08T11:30:05Z', note: '  Who opened the back door?  ' },
    }),
  });
  expect(res.status).toBe(201);
  const pull = (await res.json()) as { id: string; eventId: string };
  expect(pull.eventId).toBeTruthy();

  const card = (await db.select().from(event).where(eq(event.id, pull.eventId)))[0];
  expect(card?.type).toBe('footage_request');
  expect(card?.vehicleId).toBe('veh1');
  expect(card?.occurredAt.toISOString()).toBe('2026-12-08T11:30:05.000Z');
  expect(card?.onBoard).toBe(true);
  const notes = await db.select().from(eventComment).where(eq(eventComment.eventId, pull.eventId));
  expect(notes.map((n) => [n.body, n.authorName])).toEqual([
    ['Who opened the back door?', 'Owner'],
  ]);

  await db.insert(media).values({
    id: 'm1',
    key: 'm1',
    ident: 'cam-1',
    vehicleId: 'veh1',
    kind: 'clip',
    source: 'sd',
    channel: 1,
    startedAt: new Date('2026-12-08T11:29:50Z'),
    durationMs: 30_000,
    sizeBytes: 100,
    status: 'ready',
    storageKey: 'm1.mp4',
    contentType: 'video/mp4',
    fileName: 'm1.mp4',
  });
  await db.update(sdRequest).set({ status: 'running' }).where(eq(sdRequest.id, pull.id));
  await finish(pull.id, ['m1'], 100);
  expect((await db.select().from(media).where(eq(media.id, 'm1')))[0]?.eventId).toBe(pull.eventId);
});

it('refuses a card without its moment, and a pull alone makes no card', async () => {
  const ask = (card: unknown) =>
    appFor(owner).request('/sd/requests', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        vehicleId: 'veh1',
        channels: [1],
        from: '2026-12-08T11:29:50Z',
        to: '2026-12-08T11:30:20Z',
        card,
      }),
    });
  expect((await ask({ note: 'no moment' })).status).toBe(400);
  const plain = (await (await ask(undefined)).json()) as { eventId: string | null };
  expect(plain.eventId).toBeNull();
});

/// The queue pages and narrows on the server: a unit's pulls never fall off behind a hundred newer
/// ones of the rest of the fleet, which is what the console filtering a first page used to do.
it("pages the queue and narrows it to a unit's own pulls", async () => {
  await db.insert(vehicle).values({ id: 'veh-busy', ident: 'cam-busy', name: 'Van Busy' });
  const base = Date.parse('2026-12-01T00:00:00Z');
  const pull = (id: string, vehicleId: string, minute: number) => ({
    id,
    vehicleId,
    channels: [1],
    from: new Date(base + minute * 60_000),
    to: new Date(base + (minute + 1) * 60_000),
    mediaIds: [],
    askedAt: new Date(base + minute * 60_000),
  });
  await db
    .insert(sdRequest)
    .values([
      pull('pull-old', 'veh1', 0),
      ...Array.from({ length: 5 }, (_, i) => pull(`pull-busy-${i}`, 'veh-busy', 10 + i)),
    ]);
  type Queue = { requests: { id: string }[]; total: number; page: number; pageSize: number };
  const read = async (query: string) =>
    (await (await appFor(owner).request(`/sd/requests${query}`)).json()) as Queue;

  const first = await read('?units=veh-busy&pageSize=2');
  expect(first.requests.map((r) => r.id)).toEqual(['pull-busy-4', 'pull-busy-3']);
  expect([first.total, first.page, first.pageSize]).toEqual([5, 1, 2]);
  const last = await read('?units=veh-busy&pageSize=2&page=3');
  expect(last.requests.map((r) => r.id)).toEqual(['pull-busy-0']);
  const own = await read('?units=veh1');
  expect(own.requests.map((r) => r.id)).toContain('pull-old');
  expect(own.requests.every((r) => !r.id.startsWith('pull-busy'))).toBe(true);
  expect((await read('')).total).toBe(own.total + 5);
});
