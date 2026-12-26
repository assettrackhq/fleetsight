// What one batch leaves behind, pinned for the statements that write it in bulk: a message later
// in the batch must not change what an earlier one sees, and a repeat inside the batch is a repeat.

import type { IngestBatch, IngestPosition } from '@routly/contract';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

const { db } = await import('../../db/client.js');
const { dataUsage, event, media, paramKeys, sensorChange, telemetry, vehicle } = await import(
  '../../db/schema.js'
);
const { apply } = await import('./ingest.js');
const { namedColumns } = await import('./along.js');
const { limits } = await import('../../config/limits.js');
const { jobContext } = await import('../../adapters/engine/jobContext.js');

const START = Date.UTC(2026, 4, 4, 8, 0, 0);
const MINUTE = 60_000;

function fix(ident: string, minute: number, patch: Partial<IngestPosition> = {}): IngestPosition {
  const at = new Date(START + minute * MINUTE).toISOString();
  return {
    ident,
    timestamp: at,
    receivedAt: at,
    'position.latitude': 59 + minute / 1000,
    'position.longitude': 18,
    'position.speed': 30 + minute,
    'position.direction': 90,
    'position.altitude': 5,
    ...patch,
    params: { 'position.valid': true, 'jt808.status': 1, ...patch.params },
  };
}

const send = (part: Omit<IngestBatch, 'gateway' | 'sentAt'>) =>
  apply({ gateway: 't', sentAt: new Date().toISOString(), ...part });

const unit = async (ident: string) =>
  (await db.select().from(vehicle)).find((v) => v.ident === ident) as typeof vehicle.$inferSelect;

async function changesOf(ident: string) {
  return (
    (await db.select().from(sensorChange))
      /// Every fix here says the ignition is on: kept once per unit, and not what these cases
      /// are about.
      .filter((row) => row.ident === ident && !row.key.includes('.'))
      .sort((a, b) => a.at.getTime() - b.at.getTime() || a.key.localeCompare(b.key))
      .map((row) => [(row.at.getTime() - START) / MINUTE, row.key, row.value])
  );
}

it('moves a unit to its newest fix whatever the order of the batch, and keeps what a fix lacks', async () => {
  await db
    .insert(vehicle)
    .values({ id: 'b-order', ident: 'b-order', name: 'Order', odometerKm: 77 });
  await send({
    positions: [
      fix('b-order', 5),
      fix('b-order', 9),
      fix('b-order', 2, { params: { 'jt808.0x01': 10_000 } }),
    ],
  });
  /// The newest fix, 9, has no odometer; the older fix that has one does not stand in for it.
  expect(await unit('b-order')).toMatchObject({ lat: 59.009, speedKmh: 39, odometerKm: 77 });

  /// A batch the gateway held back does not move the unit to where it was.
  await send({ positions: [fix('b-order', 3)] });
  expect(await unit('b-order')).toMatchObject({ lat: 59.009 });
});

it('moves the pin on a position without a fix and keeps the fix as a reading, but not on 0,0', async () => {
  await db.insert(vehicle).values([{ id: 'b-nofix', ident: 'b-nofix', name: 'No fix', lat: 10 }]);
  await send({
    positions: [
      fix('b-nofix', 1, { params: { 'position.valid': false } }),
      fix('b-nofix', 2, { 'position.latitude': 0, 'position.longitude': 0 }),
    ],
  });
  expect(await unit('b-nofix')).toMatchObject({ lat: 59.001, connected: true });
  const rows = (await db.select().from(telemetry)).filter((row) => row.ident === 'b-nofix');
  expect(rows.map((r) => [r.lat, r.valid, r.fix]).sort()).toEqual([
    [0, false, true],
    [59.001, true, false],
  ]);
});

it('keeps no word on the fix when the device gave none, and shows the fix apart from the position', async () => {
  await send({
    positions: [
      fix('b-said', 1, { params: { 'position.valid': false } }),
      fix('b-said', 2, { params: { 'position.valid': 'yes' } }),
    ],
  });
  const rows = (await db.select().from(telemetry))
    .filter((row) => row.ident === 'b-said')
    .sort((a, b) => a.at.getTime() - b.at.getTime());
  expect(rows.map((r) => r.fix)).toEqual([false, null]);
  const shown = rows.map((r) => namedColumns({ ...r, keys: null }));
  expect(shown[0]).toMatchObject({ 'position.valid': true, 'position.fix': false });
  expect(shown[1]).toMatchObject({ 'position.valid': true });
  expect(shown[1]).not.toHaveProperty('position.fix');
});

it('keeps the pin on 0,0 but counts the unit as heard, in one batch with a good unit', async () => {
  await db.insert(vehicle).values([
    { id: 'b-bad', ident: 'b-bad', name: 'Bad', lat: 10 },
    { id: 'b-good', ident: 'b-good', name: 'Good', lat: 10 },
  ]);
  await send({
    positions: [
      fix('b-bad', 2, { 'position.latitude': 0, 'position.longitude': 0 }),
      fix('b-good', 1),
    ],
  });
  expect(await unit('b-bad')).toMatchObject({ lat: 10, connected: true });
  expect((await unit('b-bad')).lastSeenAt).not.toBe(null);
  expect(await unit('b-good')).toMatchObject({ lat: 59.001 });
});

it('stores the first of two fixes with one ident and time and counts the second as a repeat', async () => {
  const done = await send({
    positions: [
      fix('b-dup', 4, { 'position.latitude': 50 }),
      fix('b-dup', 4, { 'position.latitude': 51 }),
      fix('b-dup', 6),
    ],
  });
  const rows = (await db.select().from(telemetry)).filter((row) => row.ident === 'b-dup');
  expect(rows.map((row) => row.lat).sort()).toEqual([50, 59.006]);
  expect(done.written.fresh.map((p) => p['position.latitude'])).toEqual([50, 59.006]);
  expect(done.positions).toBe(3);

  const again = await send({ positions: [fix('b-dup', 4), fix('b-dup', 6)] });
  expect(again.written.fresh).toEqual([]);
});

it('keeps a parameter change to the messages stored ahead of it, inside one batch', async () => {
  const fuel = (minute: number, fuelPct: number) => fix('b-fuel', minute, { params: { fuelPct } });
  /// Unchanged at 10, then a late 5: the stored message after it gets the old value back.
  await send({ positions: [fuel(0, 50), fuel(10, 50), fuel(5, 30)] });
  expect(await changesOf('b-fuel')).toEqual([
    [0, 'fuelPct', 50],
    [5, 'fuelPct', 30],
    [10, 'fuelPct', 50],
  ]);

  /// A message later in the batch is not stored ahead of anything yet: no value is taken back.
  await send({ positions: [fuel(20, 40), fuel(30, 20), fuel(40, 20)] });
  expect(await changesOf('b-fuel')).toEqual([
    [0, 'fuelPct', 50],
    [5, 'fuelPct', 30],
    [10, 'fuelPct', 50],
    [20, 'fuelPct', 40],
    [30, 'fuelPct', 20],
    // The unchanged 40 is genuine evidence too: retention may remove its telemetry.
    [40, 'fuelPct', 20],
  ]);

  /// Newest first, then the older ones: each older change is bounded by the one stored after it.
  await send({
    positions: [
      fix('b-late', 30, { params: { door: 'open' } }),
      fix('b-late', 10, { params: { door: 'shut' } }),
      fix('b-late', 20, { params: { door: 'shut' } }),
    ],
  });
  expect(await changesOf('b-late')).toEqual([
    [10, 'door', 'shut'],
    // The late 20 reports the same value as 10, at its own genuine-report timestamp.
    [20, 'door', 'shut'],
    [30, 'door', 'open'],
  ]);
});

/// Connectivity reads this to tell a silent unit from one that talks without a fix, so a message
/// with no fix is still the newest one.
it('reads the newest message of each unit, a fix or not', async () => {
  await send({
    positions: [
      fix('b-last', 1),
      fix('b-last', 2),
      fix('b-last', 3, { params: { 'position.valid': false } }),
    ],
  });
  const latest = await jobContext.telemetry.latestPositions(['b-last', 'b-nobody']);
  expect([...latest.keys()]).toEqual(['b-last']);
  expect(latest.get('b-last')?.timestamp).toBe(new Date(START + 3 * MINUTE).toISOString());
  expect(await jobContext.telemetry.latestPositions([])).toEqual(new Map());
});

it('counts an alarm, a clip and a day of usage once however often the batch repeats them', async () => {
  await db.insert(vehicle).values({ id: 'b-cam', ident: 'b-cam', name: 'Cam' });
  const at = new Date(START).toISOString();
  const alarm = {
    key: 'a-1',
    ident: 'b-cam',
    type: 'fatigue',
    severity: 2,
    confidence: 0.9,
    occurredAt: at,
    receivedAt: at,
    lat: 59,
    lon: 18,
    speedKmh: 30,
    source: 'camera',
    alarmNo: 'n-1',
  };
  const clip = (key: string, startedAt: string) => ({
    key,
    ident: 'b-cam',
    kind: 'clip',
    channel: 1,
    startedAt,
    durationMs: 1_000,
    sizeBytes: 10,
    status: 'ready',
    storageKey: `${key}.mp4`,
    contentType: 'video/mp4',
    fileName: `${key}.mp4`,
    alarmNo: 'n-1',
  });
  const part = {
    events: [alarm, alarm],
    media: [clip('c-1', at), clip('c-1', at), clip('c-2', new Date(START + MINUTE).toISOString())],
    usage: [
      { ident: 'b-cam', day: '2026-05-04', bytes: 5 },
      { ident: 'b-cam', day: '2026-05-04', bytes: 9 },
      { ident: 'b-cam', day: '2026-05-04', bytes: 7 },
    ],
  } as unknown as Omit<IngestBatch, 'gateway' | 'sentAt'>;

  const done = await send(part);
  expect([done.events, done.media]).toEqual([1, 2]);
  const again = await send(part);
  expect([again.events, again.media]).toEqual([0, 0]);

  const owner = (await db.select().from(event)).find((row) => row.ident === 'b-cam');
  const clips = (await db.select().from(media)).filter((row) => row.ident === 'b-cam');
  expect(clips.map((row) => row.eventId)).toEqual([owner?.id, owner?.id]);
  /// The newest clip the camera sent, whichever came last; an older one delivered later moves nothing.
  expect((await unit('b-cam')).cameraLastClipAt?.getTime()).toBe(START + MINUTE);
  await send({
    media: [clip('c-0', new Date(START - MINUTE).toISOString()), clip('c-00', at)],
  } as unknown as Omit<IngestBatch, 'gateway' | 'sentAt'>);
  expect((await unit('b-cam')).cameraLastClipAt?.getTime()).toBe(START + MINUTE);
  expect((await db.select().from(dataUsage)).filter((r) => r.ident === 'b-cam')).toMatchObject([
    { bytes: 9 },
  ]);
});

it('drops a day of usage too large to store, rounds a fraction and keeps the rest', async () => {
  await send({
    usage: [
      { ident: 'usage-odd', day: '2026-05-04', bytes: 1.5 },
      { ident: 'usage-odd', day: '2026-05-05', bytes: 1e30 },
      { ident: 'usage-odd', day: '2026-05-06', bytes: 64 },
    ],
  });
  const rows = await db.select().from(dataUsage).where(eq(dataUsage.ident, 'usage-odd'));
  expect(rows.map((r) => [r.day, r.bytes]).sort()).toEqual([
    ['2026-05-04', 2],
    ['2026-05-06', 64],
  ]);
});

it('restores the old value on a stored message that an earlier batch left without parameters', async () => {
  const fuel = (minute: number, fuelPct: number) => fix('b-old', minute, { params: { fuelPct } });
  await send({ positions: [fuel(0, 50), fix('b-old', 10)] });
  await send({ positions: [fuel(5, 30)] });
  expect(await changesOf('b-old')).toEqual([
    [0, 'fuelPct', 50],
    [5, 'fuelPct', 30],
    [10, 'fuelPct', 50],
  ]);
});

it('keeps the parameters of the first of two fixes with one ident and time', async () => {
  await send({
    positions: [
      fix('b-twin', 0, { params: { fuelPct: 10 } }),
      fix('b-twin', 0, { params: { fuelPct: 99 } }),
      fix('b-twin', 5, { params: { fuelPct: 10 } }),
    ],
  });
  expect(await changesOf('b-twin')).toEqual([
    [0, 'fuelPct', 10],
    // The discarded twin cannot report 99, but this stored unchanged report is evidence.
    [5, 'fuelPct', 10],
  ]);
});

const mixed = (tag: string): IngestPosition[] => {
  const fuel = (ident: string, minute: number, fuelPct: number) =>
    fix(`${tag}-${ident}`, minute, { params: { fuelPct } });
  return [
    fuel('a', 0, 50),
    fuel('b', 0, 70),
    fuel('a', 10, 50),
    fuel('b', 10, 60),
    fuel('a', 5, 30),
    fuel('b', 5, 60),
    fuel('a', 5, 11),
    fix(`${tag}-c`, 3),
    fuel('c', 4, 5),
  ];
};

it('judges several units mixed in one batch each by its own messages', async () => {
  await send({ positions: mixed('m') });
  expect(await changesOf('m-a')).toEqual([
    [0, 'fuelPct', 50],
    [5, 'fuelPct', 30],
    [10, 'fuelPct', 50],
  ]);
  expect(await changesOf('m-b')).toEqual([
    [0, 'fuelPct', 70],
    [5, 'fuelPct', 60],
    [10, 'fuelPct', 60],
  ]);
  expect(await changesOf('m-c')).toEqual([[4, 'fuelPct', 5]]);
});

it('writes the same whatever the size of a statement', async () => {
  const ingest = limits.ingest as { rowsPerInsert: number };
  const was = ingest.rowsPerInsert;
  ingest.rowsPerInsert = 2;
  try {
    await send({ positions: mixed('s') });
  } finally {
    ingest.rowsPerInsert = was;
  }
  for (const ident of ['a', 'b', 'c'])
    expect(await changesOf(`s-${ident}`)).toEqual(await changesOf(`m-${ident}`));
  expect(await db.$count(telemetry, eq(telemetry.ident, 's-a'))).toBe(3);
});

it('records the set of keys each message carried, one row per distinct set', async () => {
  await db.insert(vehicle).values({ id: 'b-keys', ident: 'b-keys', name: 'Keys' });
  await send({
    positions: [
      fix('b-keys', 1, { params: { 'ain.0': 1 } }),
      fix('b-keys', 2, { params: { 'ain.0': 2 } }),
      fix('b-keys', 3, { params: { 'ain.1': 5 } }),
    ],
  });
  const sets = async () =>
    (
      await db
        .select({ keys: paramKeys.keys })
        .from(telemetry)
        .leftJoin(paramKeys, eq(paramKeys.id, telemetry.keysId))
        .where(eq(telemetry.ident, 'b-keys'))
        .orderBy(telemetry.at)
    ).map((r) => r.keys);
  expect(await sets()).toEqual([
    ['ain.0', 'jt808.status', 'position.valid'],
    ['ain.0', 'jt808.status', 'position.valid'],
    ['ain.1', 'jt808.status', 'position.valid'],
  ]);
  const before = await db.$count(paramKeys);
  await send({ positions: [fix('b-keys', 4, { params: { 'ain.0': 3 } })] });
  expect(await db.$count(paramKeys)).toBe(before);
});

it('counts satellites as carried only when the message had them', async () => {
  await db.insert(vehicle).values({ id: 'b-sats', ident: 'b-sats', name: 'Sats' });
  await send({ positions: [fix('b-sats', 1, { 'position.satellites': 7 }), fix('b-sats', 2)] });
  const sets = (
    await db
      .select({ keys: paramKeys.keys })
      .from(telemetry)
      .leftJoin(paramKeys, eq(paramKeys.id, telemetry.keysId))
      .where(eq(telemetry.ident, 'b-sats'))
      .orderBy(telemetry.at)
  ).map((r) => r.keys);
  expect(sets).toEqual([
    ['jt808.status', 'position.satellites', 'position.valid'],
    ['jt808.status', 'position.valid'],
  ]);
});

it('counts a named key as not carried when its value is one its column cannot hold', async () => {
  await db.insert(vehicle).values({ id: 'b-wrongtype', ident: 'b-wrongtype', name: 'Typed' });
  await send({
    positions: [
      fix('b-wrongtype', 1, {
        params: {
          'engine.ignition.status': 1,
          'vehicle.mileage': 'far',
          'gsm.signal.level': 2.5,
          'ain.0': 4,
        },
      }),
      fix('b-wrongtype', 2, { params: { 'vehicle.mileage': 12.5, 'gsm.signal.level': 20 } }),
    ],
  });
  const sets = (
    await db
      .select({ keys: paramKeys.keys })
      .from(telemetry)
      .leftJoin(paramKeys, eq(paramKeys.id, telemetry.keysId))
      .where(eq(telemetry.ident, 'b-wrongtype'))
      .orderBy(telemetry.at)
  ).map((r) => r.keys);
  expect(sets).toEqual([
    ['ain.0', 'jt808.status', 'position.valid'],
    ['gsm.signal.level', 'jt808.status', 'position.valid', 'vehicle.mileage'],
  ]);
});
