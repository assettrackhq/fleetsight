import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { IngestBatch, IngestPosition } from '@routly/contract';
import { expect, it } from 'vitest';

const { db } = await import('../db/client.js');
const { calcState, dataUsage, media, sdRequest, sensorChange, telemetry, vehicle } = await import(
  '../db/schema.js'
);
const { ingest } = await import('./ingest.js');
const { paramsAlong } = await import('../domain/ingest/paramsRead.js');
const { Hono } = await import('hono');
const { jobs } = await import('../ports/index.js');

const app = new Hono();
app.route('/', ingest);

const IDENT = 'cam-ingest';
const START = Date.UTC(2026, 4, 4, 8, 0, 0);
const MINUTE = 60 * 1000;

function position(minute: number, patch: Partial<IngestPosition> = {}): IngestPosition {
  const at = new Date(START + minute * MINUTE).toISOString();
  return {
    ident: IDENT,
    timestamp: at,
    receivedAt: at,
    'position.latitude': 59.33 + minute / 1000,
    'position.longitude': 18.06 + minute / 1000,
    'position.speed': 50,
    'position.direction': 90,
    'position.altitude': 20,
    ...patch,
    params: { 'position.valid': true, 'jt808.status': 1, ...patch.params },
  };
}

async function post(batch: Omit<IngestBatch, 'gateway' | 'sentAt'>) {
  // The secret is empty in a test, and an empty secret accepts an unsigned body: see
  // infra/signature.ts. So this exercises the route itself, not the HMAC.
  const res = await app.request('/', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ gateway: 'test', sentAt: new Date().toISOString(), ...batch }),
  });
  expect(res.status).toBe(202);
  await jobs().run('intake');
}

it('runs the engine on the positions it stored', async () => {
  await db.insert(vehicle).values({ id: 'veh-ingest', ident: IDENT, name: 'Ingest' });

  await post({
    positions: [
      position(0, { params: { 'jt808.status': 0 }, 'position.speed': 0 }),
      position(1),
      position(2),
      position(3),
    ],
  });

  /// The engine stores a calculator's state before it writes any interval, so a state row for this
  /// device is what proves the route actually fed it the batch rather than only the telemetry table.
  const state = await db.select().from(calcState);
  expect(state.length).toBeGreaterThan(0);
  expect(state.every((row) => row.deviceKey === 'veh-ingest')).toBe(true);
});

it('stores an invalid fix, marked, keeps it off the engine and the pin, and counts it as heard', async () => {
  await db
    .insert(vehicle)
    .values({ id: 'veh-noise', ident: 'cam-noise', name: 'Noise', lat: 59.3 });

  await post({
    positions: [
      {
        ...position(0),
        ident: 'cam-noise',
        params: { 'position.valid': false, 'jt808.status': 1 },
        'position.latitude': 0,
        'position.longitude': 0,
      },
    ],
  });

  const stored = (await db.select().from(telemetry)).filter((row) => row.ident === 'cam-noise');
  expect(stored.map((row) => row.valid)).toEqual([false]);
  expect((await db.select().from(calcState)).every((row) => row.deviceKey !== 'veh-noise')).toBe(
    true,
  );
  /// A bad fix never moves the pin, but it is still the unit talking: online is about the link.
  const unit = (await db.select().from(vehicle)).find((row) => row.id === 'veh-noise');
  expect(unit?.lat).toBe(59.3);
  expect(unit?.lastSeenAt).not.toBe(null);
});

it("keeps a message's alarms and parameters as the gateway sent them", async () => {
  await db.insert(vehicle).values({ id: 'veh-params', ident: 'cam-params', name: 'Params' });

  await post({
    positions: [
      {
        ...position(0),
        ident: 'cam-params',
        alarms: ['harsh_brake'],
        params: { ...position(0).params, fuelPct: 61.5, door: 'open', pto: true },
        kind: 'stored',
        receivedAt: new Date(START + 90 * MINUTE).toISOString(),
      },
      /// How a report arrived is not always said.
      { ...position(1), ident: 'cam-params' },
    ],
  });

  const rows = (await db.select().from(telemetry))
    .filter((row) => row.ident === 'cam-params')
    .sort((one, two) => one.at.getTime() - two.at.getTime());
  expect(rows.map((row) => row.alarms)).toEqual([['harsh_brake'], []]);
  const kept = (await db.select().from(sensorChange))
    .filter((row) => row.ident === 'cam-params')
    .sort((one, two) => one.at.getTime() - two.at.getTime() || one.key.localeCompare(two.key));
  expect(kept.map((row) => [row.at.getTime(), row.key, row.value])).toEqual([
    [START, 'door', 'open'],
    [START, 'fuelPct', 61.5],
    [START, 'jt808.status', 1],
    [START, 'pto', true],
    [START + MINUTE, 'jt808.status', 1],
  ]);
  expect(rows.map((row) => row.kind)).toEqual(['stored', null]);
  expect(rows[0]?.receivedAt?.getTime()).toBe(START + 90 * MINUTE);
});

it('keeps chronological report evidence, and a late message changes only its own stretch', async () => {
  const fuel = (minute: number, fuelPct: number) =>
    position(minute, {
      ident: 'cam-fuel',
      params: {
        fuelPct,
        'teltonika.21': 4,
        'teltonika.11': 8948,
        'jt808.0xeb_0x00b2': '8948',
        'jt808.0xeb_0x00d5': '8612',
        'device.imei': '861234567890123',
        'gsm.sim.iccid': '89480201020304050607',
        'gsm.sim.imsi': '232100000000001',
      },
    });
  await post({ positions: [fuel(0, 50), fuel(10, 50), fuel(20, 40)] });
  await post({ positions: [fuel(5, 30)] });

  const kept = (await db.select().from(sensorChange))
    .filter((row) => row.ident === 'cam-fuel')
    .sort((one, two) => one.at.getTime() - two.at.getTime() || one.key.localeCompare(two.key))
    .map((row) => [(row.at.getTime() - START) / MINUTE, row.key, row.value, row.reported]);
  /// Actual repeated reports remain available to resolve omitted-event fields. The late fuel
  /// reading restores the omitted signal and status only over its own stretch, without reporting them.
  expect(kept).toEqual([
    [0, 'fuelPct', 50, true],
    [0, 'jt808.status', 1, true],
    [0, 'teltonika.21', 4, true],
    [5, 'fuelPct', 30, true],
    [5, 'jt808.status', 1, true],
    [5, 'teltonika.21', 4, true],
    [10, 'fuelPct', 50, true],
    [10, 'jt808.status', 1, true],
    [10, 'teltonika.21', 4, true],
    [20, 'fuelPct', 40, true],
    [20, 'jt808.status', 1, true],
    [20, 'teltonika.21', 4, true],
  ]);
  const times = [0, 5, 10, 20].map((minute) => new Date(START + minute * MINUTE));
  expect((await paramsAlong('cam-fuel', times)).map((one) => one.fuelPct)).toEqual([
    50, 30, 50, 40,
  ]);
});

it('names an ident no vehicle claims and stores its rows anyway', async () => {
  await post({ positions: [{ ...position(0), ident: 'cam-orphan' }] });
  const stored = (await db.select().from(telemetry)).filter((row) => row.ident === 'cam-orphan');
  expect(stored).toHaveLength(1);
});

it('closes the card pull a batch of clips answers, and files them as a pull off the card', async () => {
  await db.insert(vehicle).values({ id: 'veh-sd', ident: 'cam-sd', name: 'Card' });
  await db.insert(sdRequest).values({
    id: 'pull-1',
    vehicleId: 'veh-sd',
    channels: [1],
    from: new Date(START),
    to: new Date(START + 5 * MINUTE),
    mediaIds: [],
    status: 'running',
    sentAt: new Date(START),
  });

  await post({
    media: [
      {
        key: 'card-1',
        ident: 'cam-sd',
        kind: 'clip',
        channel: 1,
        startedAt: new Date(START).toISOString(),
        durationMs: 30_000,
        sizeBytes: 2_000,
        status: 'ready',
        storageKey: 'card-1.mp4',
        contentType: 'video/mp4',
        fileName: 'card-1.mp4',
        requestId: 'pull-1',
      },
    ],
  });

  const pull = (await db.select().from(sdRequest)).find((row) => row.id === 'pull-1');
  expect(pull?.status).toBe('done');
  expect(pull?.sizeBytes).toBe(2_000);
  expect(pull?.mediaIds).toHaveLength(1);

  /// The library looks for a pull off the card apart from the clips an alarm brought in by itself,
  /// so the row has to say where it came from.
  const clip = (await db.select().from(media)).find((row) => row.key === 'card-1');
  expect(clip?.source).toBe('sd');
  expect(pull?.mediaIds[0]).toBe(clip?.id);
});

it("keeps the camera's card, lens and channels until the camera itself says otherwise", async () => {
  // After every position this file posts, so the offline notice is the newest thing heard.
  const at = new Date(START + 24 * 3600_000).toISOString();
  const camera = async () =>
    (await db.select().from(vehicle)).find(
      (row) => row.ident === IDENT,
    ) as typeof vehicle.$inferSelect;

  await post({ health: [{ ident: IDENT, at, sd: 'error', obstructed: true, lostChannels: [2] }] });
  expect(await camera()).toMatchObject({
    cameraSd: 'failing',
    cameraObstructed: true,
    cameraLostChannels: [2],
  });

  /// The gateway's offline notice names nothing but the line, and must not wipe the faults.
  await post({ health: [{ ident: IDENT, at, online: false }] });
  expect(await camera()).toMatchObject({
    connected: false,
    cameraSd: 'failing',
    cameraObstructed: true,
    cameraLostChannels: [2],
  });

  await post({ health: [{ ident: IDENT, at, sd: 'ok', obstructed: false, lostChannels: [] }] });
  expect(await camera()).toMatchObject({
    connected: true,
    cameraSd: 'ok',
    cameraObstructed: false,
    cameraLostChannels: [],
  });
});

it('dates a fault from the notice that first reported it, not the latest one', async () => {
  const hour = (n: number) => new Date(START + (30 + n) * 3600_000).toISOString();
  const camera = async () =>
    (await db.select().from(vehicle)).find(
      (row) => row.ident === IDENT,
    ) as typeof vehicle.$inferSelect;
  const fault = { ident: IDENT, sd: 'missing', obstructed: true };

  await post({ health: [{ ...fault, at: hour(0), lostChannels: [2] }] });
  await post({ health: [{ ...fault, at: hour(1), lostChannels: [2, 3] }] });
  let row = await camera();
  expect(row.cameraSdSince).toEqual(new Date(hour(0)));
  expect(row.cameraObstructedSince).toEqual(new Date(hour(0)));
  expect(row.cameraLostSince).toEqual({ 2: hour(0), 3: hour(1) });

  await post({ health: [{ ...fault, at: hour(2), obstructed: false, lostChannels: [3] }] });
  row = await camera();
  expect(row.cameraSdSince).toEqual(new Date(hour(0)));
  expect(row.cameraObstructedSince).toEqual(new Date(hour(2)));
  expect(row.cameraLostSince).toEqual({ 3: hour(1) });
});

it('stores a day of usage per ident, and a redelivered batch changes nothing', async () => {
  const batch = {
    usage: [
      { ident: IDENT, day: '2026-05-04', bytes: 1_610 },
      { ident: 'cam-noise', day: '2026-05-04', bytes: 90 },
    ],
  };
  await post(batch);
  await post(batch);

  /// Two rows on one day is what proves the ident is in the key: a key on the day alone would
  /// have collapsed them into one.
  const rows = (await db.select().from(dataUsage)).filter((row) => row.day === '2026-05-04');
  expect(rows).toHaveLength(2);
  expect(rows.find((row) => row.ident === IDENT)?.bytes).toBe(1_610);
  expect(rows.find((row) => row.ident === 'cam-noise')?.bytes).toBe(90);
});

it('raises a day saved as a running total, and never lowers it', async () => {
  /// Low first, then high: a row that only ever ignores the conflict would stay at 12, and one
  /// that added them would read 4_108.
  await post({ usage: [{ ident: IDENT, day: '2026-05-05', bytes: 12 }] });
  await post({ usage: [{ ident: IDENT, day: '2026-05-05', bytes: 4_096 }] });
  await post({ usage: [{ ident: IDENT, day: '2026-05-05', bytes: 7 }] });

  const row = (await db.select().from(dataUsage)).find(
    (r) => r.ident === IDENT && r.day === '2026-05-05',
  );
  expect(row?.bytes).toBe(4_096);
});

it('drops a usage row it cannot trust and keeps the rest of the batch', async () => {
  await post({
    usage: [
      /// The shape is right and the date is not: a month 13 and a 45th have to be dropped too.
      { ident: IDENT, day: '2026-13-45', bytes: 900 },
      { ident: IDENT, day: '2026-02-30', bytes: 900 },
      { ident: IDENT, day: '06-05-2026', bytes: 900 },
      { ident: IDENT, day: '2026-05-06', bytes: -1 },
      /// A NaN leaves the gateway as a JSON null, which is what the route has to survive.
      { ident: IDENT, day: '2026-05-07', bytes: Number.NaN },
      { ident: IDENT, day: '2026-05-08', bytes: 512 },
    ],
  });

  const days = (await db.select().from(dataUsage)).map((row) => row.day);
  expect(days).toContain('2026-05-08');
  for (const bad of ['2026-13-45', '2026-02-30', '06-05-2026', '2026-05-06', '2026-05-07']) {
    expect(days).not.toContain(bad);
  }
});

it('refuses a body that is JSON but not a batch, and queues nothing', async () => {
  for (const body of ['null', '[]', '"x"', '{"positions":5}', '{"events":[{"key":"k"}]}']) {
    const res = await app.request('/', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toMatch(/^not a batch/);
  }
});

it('takes the batch the gateway and the contract share, every part of it', async () => {
  const fixture = readFileSync(
    join(import.meta.dirname, '../../../../packages/contract/fixtures/ingest-batch.json'),
    'utf8',
  );
  const res = await app.request('/', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: fixture,
  });
  expect(res.status).toBe(202);
  await jobs().run('intake');
  const day = (await db.select().from(dataUsage)).find((row) => row.ident === '013912345678');
  expect(day?.bytes).toBe(5242880);
});
