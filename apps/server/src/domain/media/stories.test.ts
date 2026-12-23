// The library lists stories, not files: everything one recording, one card pull or one event
// left behind is one item, deleted together and turned into one event together.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inArray } from 'drizzle-orm';
import { beforeEach, expect, it } from 'vitest';

const store = mkdtempSync(join(tmpdir(), 'routly-'));
const ports = await import('../../ports/index.js');
const { diskMedia } = await import('../../ports/disk.js');
ports.install({ ...ports.deps(), media: diskMedia(store) });

const { db } = await import('../../db/client.js');
const { event, media, recording, sdRequest, storyComment, telemetry, vehicle } = await import(
  '../../db/schema.js'
);
const { dropMedia, searchMedia } = await import('./media.js');
const { indexCsv, makeStoryEvent, storyIndex } = await import('./stories.js');

const START = Date.UTC(2026, 11, 3, 9, 30, 0);

await db.insert(vehicle).values({ id: 'veh1', ident: 'cam-1', name: 'Van Alpha' });

async function file(id: string, at: number, patch: Partial<typeof media.$inferInsert> = {}) {
  await db.insert(media).values({
    id,
    key: id,
    ident: 'cam-1',
    vehicleId: 'veh1',
    kind: 'clip',
    source: 'sd',
    channel: 1,
    startedAt: new Date(START + at * 1000),
    durationMs: 10_000,
    sizeBytes: 100,
    status: 'ready',
    storageKey: `${id}.mp4`,
    contentType: 'video/mp4',
    fileName: `${id}.mp4`,
    // Intake stamps the story on the row, so a fixture that writes one stands in for it.
    storyKey: patch.recordingId ?? patch.eventId ?? id,
    ...patch,
  });
}

async function pull(id: string, mediaIds: string[]) {
  await db.insert(sdRequest).values({
    id,
    vehicleId: 'veh1',
    channels: [1, 2],
    from: new Date(START),
    to: new Date(START + 60_000),
    mediaIds,
    status: 'done',
  });
  // The pull a file arrived in is its story, whatever recording played it back.
  if (mediaIds.length)
    await db.update(media).set({ storyKey: id }).where(inArray(media.id, mediaIds));
}

async function happening(id: string, type = 'harsh_brake') {
  await db.insert(event).values({
    id,
    key: id,
    ident: 'cam-1',
    vehicleId: 'veh1',
    type,
    occurredAt: new Date(START),
    receivedAt: new Date(START),
  });
}

beforeEach(async () => {
  await db.delete(media);
  await db.delete(sdRequest);
  await db.delete(recording);
  await db.delete(event);
});

it('lists the files of one pull as one story, every camera a part', async () => {
  await file('a', 0, { channel: 1 });
  await file('b', 0, { channel: 2 });
  await file('c', 30, { channel: 1 });
  await pull('p1', ['a', 'b', 'c']);
  await file('lone', 600);

  const page = await searchMedia({ pageSize: '10' }, 'UTC');
  expect(page.total).toBe(2);
  const story = page.media.find((m) => m.story.kind === 'pull');
  expect(story?.story.id).toBe('p1');
  expect(story?.parts?.map((p) => p.id).sort()).toEqual(['a', 'b', 'c']);
  expect(page.media.find((m) => m.id === 'lone')?.story).toMatchObject({
    kind: 'file',
    id: 'lone',
  });
});

it('keeps a pull played back through the recorder a pull, not a live recording', async () => {
  await db
    .insert(recording)
    .values({ id: 'pull-veh1-1-2', vehicleId: 'veh1', ident: 'cam-1', startedAt: new Date(START) });
  await file('a', 0, { channel: 1, recordingId: 'pull-veh1-1-2' });
  await pull('p1', ['a']);

  const [item] = (await searchMedia({}, 'UTC')).media;
  expect(item?.story).toMatchObject({ kind: 'pull', id: 'p1' });
});

it('lists the clips of one event as one story named by its type', async () => {
  await happening('e1');
  await file('x', 0, { source: 'event', eventId: 'e1', channel: 1 });
  await file('y', 0, { source: 'event', eventId: 'e1', channel: 2 });

  const [item] = (await searchMedia({}, 'UTC')).media;
  expect(item?.story).toMatchObject({ kind: 'event', id: 'e1' });
  expect(item?.eventType).toBe('harsh_brake');
  expect(item?.parts).toHaveLength(2);
});

it('keeps a recording saved as an event one recording story', async () => {
  await happening('e2', 'live_recording');
  await db.insert(recording).values({
    id: 'r1',
    vehicleId: 'veh1',
    ident: 'cam-1',
    startedAt: new Date(START),
    eventId: 'e2',
  });
  await file('r-a', 0, { source: 'live', recordingId: 'r1', eventId: 'e2', channel: 1 });
  await file('r-b', 0, { source: 'live', recordingId: 'r1', eventId: 'e2', channel: 2 });

  const page = await searchMedia({}, 'UTC');
  expect(page.total).toBe(1);
  expect(page.media[0]?.story).toMatchObject({ kind: 'recording', id: 'r1' });
});

it('deletes every file of the story and nothing else', async () => {
  await file('a', 0);
  await file('b', 0, { channel: 2 });
  await pull('p1', ['a', 'b']);
  await file('other', 600);

  expect((await dropMedia('b'))?.map((r) => r.id).sort()).toEqual(['a', 'b']);
  expect((await db.select().from(media)).map((r) => r.id)).toEqual(['other']);
});

it('makes one footage event for a pull, and gives the same one back when asked again', async () => {
  await file('a', 5);
  await file('b', 0, { channel: 2 });
  await pull('p1', ['a', 'b']);

  const first = await makeStoryEvent('a', 'Owner');
  expect(first?.made).toBe(true);
  const made = await db.select().from(event);
  expect(made).toHaveLength(1);
  expect(made[0]).toMatchObject({ type: 'footage', vehicleId: 'veh1' });
  expect(made[0]?.occurredAt.getTime()).toBe(START);
  expect((await db.select().from(media)).every((r) => r.eventId === first?.eventId)).toBe(true);

  expect(await makeStoryEvent('b', 'Owner')).toEqual({ eventId: first?.eventId, made: false });
  expect(await makeStoryEvent('missing', 'Owner')).toBeNull();
});

it('makes one event when the same story is asked for twice at once', async () => {
  await file('a', 5);
  await file('b', 0, { channel: 2 });
  await pull('p1', ['a', 'b']);
  await db
    .insert(recording)
    .values({ id: 'r3', vehicleId: 'veh1', ident: 'cam-1', startedAt: new Date(START) });
  await file('r-b', 0, { source: 'live', recordingId: 'r3' });

  const [one, two] = await Promise.all([
    makeStoryEvent('a', 'Owner'),
    makeStoryEvent('b', 'Owner'),
  ]);
  const live = await Promise.all([makeStoryEvent('r-b', 'Owner'), makeStoryEvent('r-b', 'Owner')]);
  expect(one?.eventId).toBe(two?.eventId);
  expect(live[0]?.eventId).toBe(live[1]?.eventId);
  expect(await db.select().from(event)).toHaveLength(2);
});

/// An alarm's clip is tied to its event, and the event is kept off the board until an alert or a
/// person says otherwise: asking for the clip's card is a person saying so.
it('puts an alarm kept off the board on it when its clip is made a card, once', async () => {
  const at = new Date(START);
  await db.insert(event).values({
    id: 'ev-off',
    key: 'cam-1:ev-off',
    ident: 'cam-1',
    vehicleId: 'veh1',
    type: 'fatigue',
    severity: 6,
    occurredAt: at,
    receivedAt: at,
    onBoard: false,
    ingestedAt: at,
  });
  await file('clip', 0, { source: 'event', eventId: 'ev-off' });

  expect(await makeStoryEvent('clip', 'Owner')).toEqual({ eventId: 'ev-off', made: true });
  const [card] = await db.select().from(event);
  expect(card).toMatchObject({ onBoard: true, severity: 6, assigneeId: null });
  expect(card?.ingestedAt?.getTime()).toBeGreaterThan(at.getTime());
  expect(await makeStoryEvent('clip', 'Owner')).toEqual({ eventId: 'ev-off', made: false });
});

it('makes a recording into its live recording event', async () => {
  await db
    .insert(recording)
    .values({ id: 'r2', vehicleId: 'veh1', ident: 'cam-1', startedAt: new Date(START) });
  await file('r-a', 0, { source: 'live', recordingId: 'r2' });

  const made = await makeStoryEvent('r-a', 'Owner');
  expect((await db.select().from(event))[0]).toMatchObject({
    id: made?.eventId,
    type: 'live_recording',
  });
});

it('indexes a pull for download: camera, times, quality and where, gone files left out', async () => {
  await file('a', 0, { channel: 1, fileName: 'a.mp4' });
  await file('b', 0, { channel: 2, fileName: 'b.mp4' });
  await file('c', 30, { channel: 2, status: 'gone' });
  await pull('p1', ['a', 'b', 'c']);
  await db.update(sdRequest).set({ quality: 'hd' });
  await db
    .insert(telemetry)
    .values({ ident: 'cam-1', at: new Date(START - 5_000), lat: 57.7, lon: 11.9, valid: true });

  const found = await storyIndex('b');
  expect(found?.unit).toBe('Van Alpha');
  expect(found?.lines.map((l) => [l.file, l.channel, l.quality, l.lat])).toEqual([
    ['Van-Alpha_20261203_093000-093010Z_ch1-Channel-1.mp4', 1, 'hd', 57.7],
    ['Van-Alpha_20261203_093000-093010Z_ch2-Channel-2.mp4', 2, 'hd', 57.7],
  ]);
  expect(found?.lines[0]?.end).toBe('2026-12-03T09:30:10.000Z');
  expect(found?.lines[0]?.address).toMatch(/^near /);
  expect(found?.lines[0]?.addressCredit).toContain('GeoNames');
  const csv = indexCsv(found?.lines ?? []);
  expect(csv.split('\n')[0]).toBe(
    'file,camera,channel,start,end,duration_s,size_bytes,quality,lat,lon,address,address_credit',
  );
  expect(csv).toContain('Van-Alpha_20261203_093000-093010Z_ch2-Channel-2.mp4,');
  expect(csv).toContain('Place names by GeoNames (https://www.geonames.org), CC BY 4.0');
});

it('keeps one thread per story, the event thread once the story is an event', async () => {
  const { addStoryComment, storyComments } = await import('./storyComments.js');
  await db.delete(storyComment);
  await file('a', 0);
  await file('b', 0, { channel: 2 });
  await pull('p1', ['a', 'b']);

  await addStoryComment('a', { id: 'u1', name: 'Owner' }, 'blurry at the start');
  expect((await storyComments('b'))?.map((c) => c.body)).toEqual(['blurry at the start']);
  expect(await storyComments('missing')).toBeNull();

  await happening('e9');
  await db.update(event).set({ onBoard: true });
  await db.update(media).set({ eventId: 'e9' });
  await addStoryComment('b', { id: 'u1', name: 'Owner' }, 'sent to the insurer');
  expect((await storyComments('a'))?.map((c) => c.body)).toEqual(['sent to the insurer']);
});

it('says who started a story and when', async () => {
  const { storyStarts } = await import('./stories.js');
  await pull('p2', []);
  await db.update(sdRequest).set({ askedByName: 'Kim' });
  expect((await storyStarts([{ kind: 'pull', id: 'p2' }])).get('p2')?.by).toBe('Kim');
});

it('narrows the library to a list of units, alone or beside `unit`', async () => {
  await file('u1', 0);
  expect((await searchMedia({ units: 'veh1' }, 'UTC')).total).toBeGreaterThan(0);
  expect((await searchMedia({ units: 'nope, veh1' }, 'UTC')).total).toBe(
    (await searchMedia({ unit: 'veh1' }, 'UTC')).total,
  );
  expect((await searchMedia({ units: 'nope' }, 'UTC')).total).toBe(0);
  expect((await searchMedia({ unit: 'veh1', units: 'nope' }, 'UTC')).total).toBe(0);
});

it('makes a card pull played back through the recorder a footage card, not a live one', async () => {
  await db
    .insert(recording)
    .values({ id: 'pull-veh1-1', vehicleId: 'veh1', ident: 'cam-1', startedAt: new Date(START) });
  await file('a', 0, { channel: 1, recordingId: 'pull-veh1-1' });
  await pull('p1', ['a']);

  const made = await makeStoryEvent('a', 'Owner');
  const [card] = await db.select().from(event);
  expect(card).toMatchObject({ id: made?.eventId, type: 'footage' });
});

it('puts a card where the unit was when the footage started, not where it is now', async () => {
  await db.delete(telemetry);
  await db.update(vehicle).set({ lat: 1, lon: 1, speedKmh: 0 });
  await db.insert(telemetry).values([
    { ident: 'cam-1', at: new Date(START - 60_000), lat: 52.2, lon: 21.0, speedKmh: 40 },
    { ident: 'cam-1', at: new Date(START + 600_000), lat: 50.0, lon: 19.9, speedKmh: 70 },
  ]);
  await file('a', 0);
  await pull('p1', ['a']);
  await makeStoryEvent('a', 'Owner');
  expect((await db.select().from(event))[0]).toMatchObject({ lat: 52.2, lon: 21.0, speedKmh: 40 });

  await db.delete(event);
  await db.update(media).set({ eventId: null });
  await db
    .insert(recording)
    .values({ id: 'r3', vehicleId: 'veh1', ident: 'cam-1', startedAt: new Date(START) });
  await file('r-a', 0, { source: 'live', recordingId: 'r3' });
  await makeStoryEvent('r-a', 'Owner');
  expect((await db.select().from(event))[0]).toMatchObject({
    type: 'live_recording',
    lat: 52.2,
    lon: 21.0,
  });
  await db.delete(telemetry);
});
