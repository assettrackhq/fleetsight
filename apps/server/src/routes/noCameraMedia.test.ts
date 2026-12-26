// A unit whose cameras go to 0 keeps what they recorded: the rows, the files and the days they are
// kept for, reachable where recordings are, and the unit's own again once it has a camera.
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

const ports = await import('../ports/index.js');
const files = new Set(['old.mp4', 'fresh.mp4']);
ports.install({
  ...ports.deps(),
  media: {
    ...ports.deps().media,
    remove: async (key) => void files.delete(key),
  },
});

const { db } = await import('../db/client.js');
const { media, recording, vehicle } = await import('../db/schema.js');
const { changeUnit, channelsOf } = await import('../domain/fleet/index.js');
const { expireClips, searchMedia, startRecording } = await import('../domain/media/index.js');

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.now();
const names = [
  { name: 'Road', on: true },
  { name: 'Cabin', on: false },
];
await db
  .insert(vehicle)
  .values({ id: 'v1', ident: 'dev-1', name: 'Van 1', cameraChannels: 2, channels: names });
const clip = (id: string, expires: number) => ({
  id,
  key: id,
  ident: 'dev-1',
  vehicleId: 'v1',
  kind: 'clip' as const,
  source: 'event' as const,
  channel: 1,
  startedAt: new Date(NOW - 3 * DAY),
  durationMs: 10_000,
  sizeBytes: 1,
  status: 'ready' as const,
  storageKey: `${id}.mp4`,
  contentType: 'video/mp4',
  fileName: `${id}.mp4`,
  expiresAt: new Date(expires),
});
await db.insert(media).values([clip('fresh', NOW + 9 * DAY), clip('old', NOW + DAY)]);

it('keeps every recording when the cameras go to 0, for as long as before', async () => {
  const running = (await startRecording('v1', 'u1'))!;
  await db.update(media).set({ recordingId: running.id, source: 'live', storyKey: running.id });
  const before = await db.select().from(media).orderBy(media.id);
  expect(await changeUnit('v1', { cameraChannels: null })).toMatchObject({ cameraChannels: null });

  expect(
    (await db.select().from(recording).where(eq(recording.id, running.id)))[0]?.endedAt,
  ).toBeInstanceOf(Date);
  expect(await db.select().from(media).orderBy(media.id)).toEqual(before);
  expect([...files].sort()).toEqual(['fresh.mp4', 'old.mp4']);
  for (const query of [{}, { unit: 'v1' }])
    expect((await searchMedia(query, 'UTC')).media[0]?.story).toMatchObject({
      kind: 'recording',
      id: running.id,
    });
  expect(await expireClips(new Date(NOW))).toBe(0);

  expect(await expireClips(new Date(NOW + 2 * DAY))).toBe(1);
  expect([...files]).toEqual(['fresh.mp4']);
  expect((await db.select().from(media).where(eq(media.id, 'fresh')))[0]?.status).toBe('ready');
});

it('gives the unit its named channels back with its count', async () => {
  const back = await changeUnit('v1', { cameraChannels: 2 });
  if (!back || typeof back !== 'object' || 'error' in back) throw new Error('not changed');
  expect(channelsOf(back)).toEqual(names);
});

it('ends the recording when a camera becomes a tracker too', async () => {
  const running = (await startRecording('v1', 'u1'))!;

  await changeUnit('v1', { expectedProtocol: 'teltonika', ident: '123456789012345' });

  expect(
    (await db.select().from(recording).where(eq(recording.id, running.id)))[0]?.endedAt,
  ).toBeInstanceOf(Date);
});
