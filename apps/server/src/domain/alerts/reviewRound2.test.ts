// The second review round: per-alert silence, live heard feeding before a heard-only row begins,
// the initialization transactions, bounded heard missed ranges, and the earliest batch start.
import type { AlertBody, IngestPosition } from '@routly/contract';
import type { NormalizedMessage } from 'fleet-telematics-engine';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('../../adapters/engine/replayStore.js', async (original) => {
  const real = await original<typeof import('../../adapters/engine/replayStore.js')>();
  return { ...real, saved: vi.fn(real.saved) };
});

const { db } = await import('../../db/client.js');
const { alert, alertAction, alertFiring, calcState, interval, vehicle, zone } = await import(
  '../../db/schema.js'
);
const { ingestBatch } = await import('../ingest/ingest.js');
const { saveAlert } = await import('./index.js');
const sensors = await import('../sensors/index.js');
const { pendingReplays, requestReplay, REPLAY, decideFeed } = await import(
  '../../adapters/engine/index.js'
);
const { saved } = await import('../../adapters/engine/replayStore.js');
const { runSweeps } = await import('../../jobs/intervals.js');
const { asc, eq, inArray } = await import('drizzle-orm');

const START = Date.UTC(2026, 4, 4, 0, 0, 0);
const S = 1_000;
const at = (second: number) => new Date(START + second * S);
const iso = (second: number) => at(second).toISOString();
const TRIP = {
  movingKmh: 3,
  stillSeconds: 20,
  minMovingSeconds: 5,
  shortestSeconds: 0,
  leastKm: 0,
  gapMinutes: 1,
  idleShortestSeconds: 30,
};
const TASK = { kind: 'task', assignee: null, note: '' } as const;

async function unit(id: string, trip: Record<string, unknown> = TRIP) {
  await db.insert(vehicle).values({ id, ident: id, name: id, protocol: 'jt808', trip });
}

async function made(body: Partial<AlertBody> & Pick<AlertBody, 'trigger'>, id: string) {
  const savedAlert = await saveAlert(
    {
      name: 'Test',
      level: 'high',
      actions: [TASK],
      edges: ['start', 'end'],
      units: { unitIds: [id], groupIds: [] },
      ...body,
    },
    { id: null, name: 'Tester' },
  );
  if (!savedAlert || 'error' in savedAlert) throw new Error(JSON.stringify(savedAlert));
  await db
    .update(alert)
    .set({ createdAt: new Date(0), triggerEditedAt: new Date(0) })
    .where(eq(alert.id, savedAlert.id));
  return savedAlert.id;
}

const fix = (
  ident: string,
  second: number,
  speed: number,
  params: Record<string, number | string | boolean> = {},
): IngestPosition => ({
  ident,
  timestamp: iso(second),
  receivedAt: iso(second),
  'position.latitude': 59.33 + second / 100_000,
  'position.longitude': 18.06,
  'position.speed': speed,
  'position.direction': 45,
  'position.altitude': 20,
  params: { 'position.valid': true, 'jt808.status': 1, ...params },
});

const placeless = (
  ident: string,
  second: number,
  params: Record<string, number | string | boolean> = {},
): IngestPosition => ({
  ident,
  timestamp: iso(second),
  receivedAt: iso(second),
  'position.latitude': 0,
  'position.longitude': 0,
  'position.speed': 0,
  'position.direction': 0,
  'position.altitude': 0,
  'position.satellites': 0,
  params: { 'position.valid': true, 'jt808.status': 0, ...params },
});

async function send(positions: IngestPosition[], now: number) {
  vi.setSystemTime(at(now));
  await ingestBatch({
    gateway: 't',
    sentAt: iso(now),
    positions: positions.map((p) => ({ ...p, receivedAt: iso(now) })),
  });
}

const firings = async (alertId: string) =>
  await db
    .select()
    .from(alertFiring)
    .where(eq(alertFiring.alertId, alertId))
    .orderBy(asc(alertFiring.at), asc(alertFiring.edge));

const seen = async (alertId: string) =>
  (await firings(alertId)).map((f) => [f.edge, (f.at.getTime() - START) / S, f.status]);

const actionCount = async (alertId: string) => {
  const ids = (await firings(alertId)).map((f) => f.id);
  if (ids.length === 0) return 0;
  return (await db.select().from(alertAction).where(inArray(alertAction.firingId, ids))).length;
};

const alarmIntervals = async (id: string, alertId: string) =>
  (
    await db
      .select()
      .from(interval)
      .where(eq(interval.vehicleId, id))
      .orderBy(asc(interval.begin), asc(interval.end))
  )
    .filter((row) => row.type === `alert-${alertId}`)
    .map((row) => [(row.begin.getTime() - START) / S, (row.end.getTime() - START) / S]);

async function sweepUntilDone(id: string, now: number) {
  for (let n = 0; n < 200 && (await pendingReplays([id])).has(id); n += 1) await runSweeps(at(now));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.mocked(saved).mockClear();
});
afterEach(() => {
  vi.useRealTimers();
});

it('feeds another sensor live while a heard-only row has not begun', async () => {
  const id = 'waiting-unbegun';
  await unit(id, { ...TRIP, gapMinutes: 15 });
  await sensors.createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  await sensors.createSensor(id, {
    name: 'Temperature',
    type: 'custom',
    formula: 'io.temperature',
  });
  await made({ trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' }, edges: ['start'] }, id);
  const temp = await made(
    {
      trigger: { kind: 'sensor', sensor: 'Temperature', test: 'above', above: 8 },
      edges: ['start'],
    },
    id,
  );
  await send([placeless(id, 5, { 'io.alarm': true })], 10);
  await send([fix(id, 1, 50, { 'io.alarm': false })], 15);
  const waiting = (await pendingReplays([id])).get(id);
  expect(waiting?.heardOnly).toBe(true);
  expect(waiting?.began).toBeUndefined();

  await send([placeless(id, 30, { 'io.temperature': 12 })], 35);
  expect(await seen(temp)).toEqual([['start', 30, 'fired']]);
  expect(await actionCount(temp)).toBe(1);

  await sweepUntilDone(id, 4_000);
  expect(await seen(temp)).toEqual([['start', 30, 'fired']]);
  expect(await actionCount(temp)).toBe(1);
});

it('rolls back the heard-only initialization when saving its cursor fails', async () => {
  const id = 'heard-init-fail';
  await unit(id);
  await sensors.createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  const alarm = await made({ trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' } }, id);
  await send([placeless(id, 0, { 'io.alarm': true })], 5);
  await requestReplay(id, at(10), undefined, true);

  vi.mocked(saved).mockRejectedValueOnce(new Error('save failed'));
  await runSweeps(at(20));
  await sweepUntilDone(id, 20);
  vi.setSystemTime(at(4_000));
  await runSweeps(at(4_000));
  expect(await alarmIntervals(id, alarm)).toEqual([[0, 0]]);
});

it('rolls back a full recompute initialization when saving its cursor fails', async () => {
  const id = 'full-init-fail';
  await unit(id);
  await sensors.createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  const alarm = await made({ trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' } }, id);
  await send([placeless(id, 0, { 'io.alarm': true })], 5);
  await requestReplay(id, at(10));

  vi.mocked(saved).mockRejectedValueOnce(new Error('save failed'));
  await runSweeps(at(20));
  await sweepUntilDone(id, 20);
  vi.setSystemTime(at(4_000));
  await runSweeps(at(4_000));
  expect(await alarmIntervals(id, alarm)).toEqual([[0, 0]]);
});

it('keeps no unheard ranges for batches newer than what the live feed judged', async () => {
  const id = 'held-range';
  await unit(id);
  await sensors.createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  await made({ trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' } }, id);
  await db.insert(calcState).values({
    deviceKey: id,
    name: REPLAY,
    state: {
      from: iso(0),
      began: iso(0),
      next: iso(0),
      live: iso(100),
      liveFrom: iso(100),
      heard: { next: iso(0), live: iso(100), liveFrom: iso(100) },
    },
  });
  for (let i = 1; i <= 100; i += 1) {
    const second = 100 + i * 10;
    await send([placeless(id, second, { 'io.alarm': false })], second + 5);
  }
  const row = (await pendingReplays([id])).get(id);
  expect(row?.heard?.unheard ?? []).toEqual([]);
});

const range = (ident: string, from: number, to: number, speed = 100, step = 10) =>
  Array.from({ length: (to - from) / step + 1 }, (_, i) => fix(ident, from + i * step, speed));

it.each([
  { name: 'before its sweep clock', sweepAt: 950, from: 60, to: 70, fresh: undefined },
  { name: 'after its sweep clock', sweepAt: 955, from: 20, to: 950, fresh: 970 },
])('tells one swept speed episode with late fixes $name', async ({ sweepAt, from, to, fresh }) => {
  const id = `swept-speed-${sweepAt}`;
  await unit(id, { ...TRIP, gapMinutes: 15, stillSeconds: 120 });
  const alertId = await made(
    {
      trigger: { kind: 'speed', test: 'above', above: 90 },
      timing: { forAtLeastS: 0, ignoreUnderS: 0 },
      edges: ['start'],
    },
    id,
  );
  await send(range(id, 0, 10), 10);
  await runSweeps(at(sweepAt));
  expect(await seen(alertId)).toEqual([['start', 0, 'fired']]);

  await send(range(id, from, to), 960);
  expect((await pendingReplays([id])).has(id)).toBe(true);
  if (fresh === undefined) {
    await sweepUntilDone(id, 960);
    expect(await seen(alertId)).toEqual([['start', 0, 'fired']]);
    await runSweeps(at(1_000));
    expect(await alarmIntervals(id, alertId)).toEqual([[0, 70]]);
    return;
  }
  await send(range(id, fresh, fresh), 972);
  expect(await seen(alertId)).toEqual([['start', 0, 'fired']]);
  await sweepUntilDone(id, 972);
  expect(await seen(alertId)).toEqual([['start', 0, 'fired']]);
  await runSweeps(at(2_000));
  expect(await alarmIntervals(id, alertId)).toEqual([[0, 970]]);
  await send(range(id, 3_000, 3_000), 3_002);
  await runSweeps(at(4_000));
  expect(await seen(alertId)).toEqual([
    ['start', 0, 'fired'],
    ['start', 3_000, 'fired'],
  ]);
  expect(await alarmIntervals(id, alertId)).toEqual([
    [0, 970],
    [3_000, 3_000],
  ]);
});

it('tells one swept state episode once across stop, idle and geofence triggers', async () => {
  const id = 'swept-states';
  await unit(id, { ...TRIP, gapMinutes: 15, idleShortestSeconds: 5 });
  await db.insert(zone).values({
    id: '65065065-0650-4650-8650-650650650650',
    name: 'Swept area',
    kind: 'circle',
    centerLat: 59.33,
    centerLon: 18.06,
    radiusM: 1_000,
    colour: '#336699',
  });
  const units = { unitIds: [id], groupIds: [] };
  const alerts = await Promise.all([
    made({ trigger: { kind: 'stopped' }, timing: { ignoreUnderS: 900 }, units }, id),
    made({ trigger: { kind: 'idle' }, timing: { ignoreUnderS: 900 }, units }, id),
    made(
      {
        trigger: {
          kind: 'zone',
          zoneIds: ['65065065-0650-4650-8650-650650650650'],
          groupIds: [],
          inside: false,
        },
        timing: { ignoreUnderS: 900 },
        units,
      },
      id,
    ),
  ]);
  const [stopped, idle, geofence] = alerts;
  const outside = (from: number, to: number, step = 10) =>
    range(id, from, to, 0, step).map((position) => ({ ...position, 'position.latitude': 59.36 }));
  await send(outside(0, 100), 15);
  for (const [alertId, begin] of [
    [stopped, 60],
    [idle, 10],
    [geofence, 0],
  ] as const)
    expect(await seen(alertId)).toEqual([['start', begin, 'fired']]);
  await runSweeps(at(2_000));
  await send(outside(905, 1_870, 5), 2_025);
  for (const [alertId, begin, initialEnd] of [
    [stopped, 60, 100],
    [idle, 10, 100],
    [geofence, 0, 100],
  ] as const) {
    expect(await seen(alertId)).toEqual([
      ['start', begin, 'fired'],
      ['end', initialEnd, 'fired'],
    ]);
  }
  // The terminal sweep stands one trip gap back, then the alerts need their own 900s of silence.
  await runSweeps(at(3_675));
  for (const [alertId, begin] of [
    [stopped, 60],
    [idle, 10],
    [geofence, 0],
  ] as const) {
    // The stop interval starts when the engine does; its recipient waits for the 60s minimum.
    expect(await alarmIntervals(id, alertId)).toEqual([[0, 1_870]]);
    expect(await seen(alertId)).toEqual([
      ['start', begin, 'fired'],
      ['end', 100, 'fired'],
    ]);
  }
  await send(outside(4_870, 5_870), 5_875);
  await runSweeps(at(5_875));
  for (const [alertId, begin, next] of [
    [stopped, 60, 4_930],
    [idle, 10, 4_880],
    [geofence, 0, 4_870],
  ] as const) {
    const starts = (await seen(alertId)).filter(([kind]) => kind === 'start');
    expect(starts).toEqual([
      ['start', begin, 'fired'],
      ['start', next, 'fired'],
    ]);
  }
});

it('tells one swept trip episode once when more driving arrives before its recompute', async () => {
  const id = 'swept-trip-live';
  await unit(id, { ...TRIP, gapMinutes: 15 });
  const alertId = await made(
    {
      trigger: { kind: 'trip' },
      timing: { forAtLeastS: 0, ignoreUnderS: 3_000 },
      edges: ['start'],
    },
    id,
  );
  await send(range(id, 0, 100, 50), 100);
  await runSweeps(at(4_200));

  await send(range(id, 2_000, 4_200, 50), 4_210);
  expect((await pendingReplays([id])).has(id)).toBe(true);
  await send(range(id, 4_210, 4_250, 50), 4_255);
  expect(await seen(alertId)).toEqual([['start', 10, 'fired']]);
  await sweepUntilDone(id, 4_255);
  expect(await seen(alertId)).toEqual([['start', 10, 'fired']]);
  // The terminal sweep stands one trip gap back, then the alert needs its own 3000s of silence.
  await runSweeps(at(8_155));
  expect(await alarmIntervals(id, alertId)).toEqual([[0, 4_250]]);
  expect(await seen(alertId)).toEqual([['start', 10, 'fired']]);
});

it('asks a begun replay from the earliest message of either thread', () => {
  const message = (second: number, placed: boolean): NormalizedMessage => ({
    deviceId: 'unit',
    ident: 'unit',
    timestamp: at(second),
    serverTimestamp: at(second),
    lat: placed ? 59.33 : null,
    lon: placed ? 18.06 : null,
    altitude: 20,
    speed: placed ? 50 : null,
    course: 0,
    satellites: null,
    hdop: null,
    positionValid: placed,
    ignition: false,
    movement: null,
    gsmSignal: null,
    batteryVoltage: null,
    externalVoltage: null,
    fuelLevel: null,
    mileage: null,
    rawData: {},
  });
  const decision = decideFeed(
    { from: iso(870), began: iso(875) },
    { vehicleId: 'unit', organizationId: 'unit', messages: [message(900, true)] },
    { vehicleId: 'unit', organizationId: 'unit', messages: [message(930, false)] },
    true,
    undefined,
    undefined,
    { ...TRIP, detection: 'speed' as const },
    at(1_000),
  );
  expect(decision).toEqual({
    kind: 'replay',
    from: at(900),
    notFed: [at(900), at(930)],
    threads: 'both',
    heardAsk: { from: at(900) },
  });
});
