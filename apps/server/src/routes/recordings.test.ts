import { expect, it, vi } from 'vitest';
import type { User } from '../db/schema.js';
import type { Vars } from './kit.js';

const { db } = await import('../db/client.js');
const { event, media, telemetry, vehicle } = await import('../db/schema.js');
const { ingest } = await import('./ingest.js');
const { live } = await import('./live.js');
const { Hono } = await import('hono');
const { jobs } = await import('../ports/index.js');

const { eq } = await import('drizzle-orm');

const operator: User = {
  id: 'u1',
  email: 'op@example.com',
  name: 'Alex Berg',
  role: 'operator',
  firstName: '',
  lastName: '',
  passwordHash: '',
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

const app = new Hono<Vars>();
app.use('/live/*', async (c, next) => {
  c.set('user', operator);
  await next();
});
app.route('/ingest', ingest);
app.route('/live', live);

const IDENT = 'cam-rec';
const T0 = Date.UTC(2026, 4, 4, 8, 0, 0);
await db.insert(vehicle).values({ id: 'veh-rec', ident: IDENT, name: 'Rec', lat: 0, lon: 0 });
/// Where the unit was when the recording started, which is what its card shows.
await db.insert(telemetry).values({ ident: IDENT, at: new Date(T0 - 1000), lat: 57.7, lon: 11.9 });

const clip = (channel: number, at = T0 + 1000) => ({
  key: `live:${IDENT}:${at}`,
  ident: IDENT,
  kind: 'live_record',
  channel,
  startedAt: new Date(at).toISOString(),
  durationMs: 60_000,
  sizeBytes: 1000,
  status: 'ready',
  storageKey: `${IDENT}/2026-05-04/${IDENT}-${channel}-20260504T080001Z.mp4`,
  contentType: 'video/mp4',
  fileName: `${IDENT}-${channel}.mp4`,
});

async function ingestNow(body: unknown) {
  const res = await app.request('/ingest', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  await jobs().run('intake');
  return res;
}

const deliver = (channel: number, at?: number) =>
  ingestNow({ gateway: 't', sentAt: new Date().toISOString(), media: [clip(channel, at)] });

const post = (path: string) => app.request(`/live/veh-rec/recordings${path}`, { method: 'POST' });

it('holds every camera of one recording together, the clip that arrives after the save too', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: T0 });
  const rec = (await (await post('')).json()) as { id: string };
  vi.useRealTimers();

  expect((await deliver(1)).status).toBe(202);
  const made = (await (await post(`/${rec.id}/event`)).json()) as { id: string; type: string };
  expect(made.type).toBe('live_recording');
  expect((await deliver(2)).status).toBe(202);

  const clips = await db.select().from(media).where(eq(media.ident, IDENT));
  expect(clips.map((c) => [c.channel, c.recordingId, c.eventId]).sort()).toEqual([
    [1, rec.id, made.id],
    [2, rec.id, made.id],
  ]);
  expect((await db.select().from(event).where(eq(event.id, made.id)))[0]?.lat).toBe(57.7);
});

it('discards a recording: a clip already in goes, one arriving later is never kept', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: T0 + 3_600_000 });
  const rec = (await (await post('')).json()) as { id: string };
  vi.useRealTimers();
  expect((await deliver(1, T0 + 3_601_000)).status).toBe(202);
  expect(await (await post(`/${rec.id}/discard`)).json()).toEqual({ removed: 1 });
  expect((await deliver(2, T0 + 3_601_000)).status).toBe(202);
  expect(
    (await db.select().from(media)).filter((m) => m.startedAt.getTime() > T0 + 3_000_000),
  ).toEqual([]);
  expect((await post(`/${rec.id}/event`)).status).toBe(409);
});

it('lists a recording in the library once, with every camera as a part', async () => {
  const { clips: library } = await import('./media.js');
  const lib = new Hono<Vars>();
  lib.use('*', async (c, next) => {
    c.set('user', operator);
    await next();
  });
  lib.route('/', library);
  const page = (await (await lib.request('/?unit=veh-rec')).json()) as {
    media: { recordingId: string | null; parts: { channel: number }[] }[];
  };
  expect(page.media).toHaveLength(1);
  expect(page.media[0]?.parts.map((p) => p.channel)).toEqual([1, 2]);
});

it('files a recording of a card played back at when it was filmed, and keeps it to its recording', async () => {
  const at = T0 + 7_200_000;
  vi.useFakeTimers({ toFake: ['Date'], now: at });
  const rec = (await (await post('')).json()) as { id: string };
  vi.useRealTimers();
  const filmed = '2026-05-03T14:30:00.000Z';
  const res = await ingestNow({
    gateway: 't',
    sentAt: new Date().toISOString(),
    media: [{ ...clip(1, at + 1000), filmedAt: filmed }],
  });
  expect(res.status).toBe(202);
  const row = (
    await db
      .select()
      .from(media)
      .where(eq(media.key, `live:${IDENT}:${at + 1000}:1`))
  )[0];
  expect(row?.startedAt.toISOString()).toBe(filmed);
  expect(row?.recordingId).toBe(rec.id);
});

it('keeps two clips of one channel that began in the same second', async () => {
  const at = T0 + 10_800_000;
  const keys = ['10:00:00.1Z', '10:00:00.25Z'].map((s) => `live:${IDENT}:1:2026-05-04T${s}`);
  for (const [i, key] of keys.entries()) {
    const res = await ingestNow({
      gateway: 't',
      sentAt: new Date().toISOString(),
      media: [{ ...clip(1, at), key, storageKey: `${IDENT}/2026-05-04/second-${i}.mp4` }],
    });
    expect(res.status).toBe(202);
  }
  const rows = await db
    .select({ key: media.key })
    .from(media)
    .where(eq(media.startedAt, new Date(at)));
  expect(rows.map((r) => r.key).sort()).toEqual(keys.map((k) => `${k}:1`).sort());
});
