// A silence belongs to the heard unit, not to an alert's filtered messages: a message missing the
// alert's sensor neither starts nor hides a silence, live, in a recompute and in history.
import type { AlertBody, IngestPosition } from '@routly/contract';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { db } = await import('../../db/client.js');
const { alert, interval, vehicle } = await import('../../db/schema.js');
const { apply, ingestBatch } = await import('../ingest/ingest.js');
const { saveAlert } = await import('./index.js');
const sensors = await import('../sensors/index.js');
const { pendingReplays, requestReplay } = await import('../../adapters/engine/index.js');
const { runSweeps } = await import('../../jobs/intervals.js');
const { asc, eq } = await import('drizzle-orm');

const START = Date.UTC(2026, 4, 4, 8, 0, 0);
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

async function watched(id: string, sensor: string, trigger: AlertBody['trigger']) {
  await db.insert(vehicle).values({ id, ident: id, name: id, protocol: 'jt808', trip: TRIP });
  if (sensor === 'Alarm') {
    await sensors.createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  } else {
    await sensors.createSensor(id, {
      name: 'Temperature',
      type: 'custom',
      formula: 'io.temperature',
    });
  }
  const saved = await saveAlert(
    {
      name: 'Test',
      level: 'high',
      actions: [{ kind: 'task', assignee: null, note: '' }],
      edges: ['start', 'end'],
      units: { unitIds: [id], groupIds: [] },
      trigger,
    },
    { id: null, name: 'Tester' },
  );
  if (!saved || 'error' in saved) throw new Error(JSON.stringify(saved));
  await db
    .update(alert)
    .set({ createdAt: new Date(0), triggerEditedAt: new Date(0) })
    .where(eq(alert.id, saved.id));
  return saved.id;
}

async function madeAlert(id: string, trigger: AlertBody['trigger']) {
  const saved = await saveAlert(
    {
      name: 'Test',
      level: 'high',
      actions: [{ kind: 'task', assignee: null, note: '' }],
      edges: ['start', 'end'],
      units: { unitIds: [id], groupIds: [] },
      trigger,
    },
    { id: null, name: 'Tester' },
  );
  if (!saved || 'error' in saved) throw new Error(JSON.stringify(saved));
  await db
    .update(alert)
    .set({ createdAt: new Date(0), triggerEditedAt: new Date(0) })
    .where(eq(alert.id, saved.id));
  return saved.id;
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
  params: Record<string, number | string | boolean>,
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

const intervalsOfType = async (id: string, type: string) =>
  (
    await db
      .select()
      .from(interval)
      .where(eq(interval.vehicleId, id))
      .orderBy(asc(interval.begin), asc(interval.end))
  )
    .filter((row) => row.type === type)
    .map((row) => [(row.begin.getTime() - START) / S, (row.end.getTime() - START) / S]);

async function finish(id: string, now = 4_000) {
  for (let n = 0; n < 30 && (await pendingReplays([id])).has(id); n += 1) await runSweeps(at(now));
  vi.setSystemTime(at(now));
  await runSweeps(at(now));
}

beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));
afterEach(() => vi.useRealTimers());

it('cuts an alarm episode at a silence carried by a message without its sensor (seed 177313513)', async () => {
  const id = 'silence-alarm';
  const alertId = await watched(id, 'Alarm', { kind: 'sensor', sensor: 'Alarm', test: 'on' });
  await send([placeless(id, 364, { 'io.alarm': true })], 369);
  await send([placeless(id, 508, { 'io.temperature': 5 })], 513);
  await send([placeless(id, 525, { 'io.alarm': true })], 530);
  await finish(id);
  expect(await alarmIntervals(id, alertId)).toEqual([
    [364, 364],
    [525, 525],
  ]);
});

it('keeps one temperature episode across messages without it when the unit never pauses (seed 377812410)', async () => {
  const liveId = 'silence-temp';
  const alertId = await watched(liveId, 'Temperature', {
    kind: 'sensor',
    sensor: 'Temperature',
    test: 'above',
    above: 8,
  });
  const messages = [
    placeless(liveId, 83, { 'io.temperature': 12 }),
    placeless(liveId, 109, { 'io.alarm': true }),
    placeless(liveId, 131, { 'io.alarm': false }),
    placeless(liveId, 176, { 'io.temperature': 9 }),
  ];
  await send([messages[0]!], 88);
  await send([messages[1]!, messages[2]!], 136);
  await send([messages[3]!], 181);
  await finish(liveId);
  expect(await alarmIntervals(liveId, alertId)).toEqual([[83, 176]]);

  const refId = 'silence-temp-ref';
  const refAlert = await watched(refId, 'Temperature', {
    kind: 'sensor',
    sensor: 'Temperature',
    test: 'above',
    above: 8,
  });
  vi.setSystemTime(at(4_000));
  await apply({
    gateway: 't',
    sentAt: iso(4_000),
    positions: messages.map((p) => ({ ...p, ident: refId, receivedAt: iso(181) })),
  });
  await requestReplay(refId, new Date(0));
  await finish(refId);
  expect(await alarmIntervals(refId, refAlert)).toEqual([[83, 176]]);
});

it('does not close a sensor episode by sweep while the unit keeps sending without its sensor', async () => {
  const id = 'sweep-unit-active';
  const alertId = await watched(id, 'Temperature', {
    kind: 'sensor',
    sensor: 'Temperature',
    test: 'above',
    above: 8,
  });
  await send([placeless(id, 0, { 'io.temperature': 12 })], 5);
  await send([placeless(id, 30, { 'io.alarm': true })], 35);
  await send([placeless(id, 60, { 'io.alarm': false })], 65);
  vi.setSystemTime(at(90));
  await runSweeps(at(90));
  expect(await alarmIntervals(id, alertId)).toEqual([]);
  await send([placeless(id, 100, { 'io.temperature': 9 })], 105);
  await finish(id);
  expect(await alarmIntervals(id, alertId)).toEqual([[0, 100]]);
});

it('sweeps a trip and speed alert closed while the unit keeps sending without a place', async () => {
  const id = 'sweep-placed';
  await db.insert(vehicle).values({ id, ident: id, name: id, protocol: 'jt808', trip: TRIP });
  const speedAlert = await madeAlert(id, { kind: 'speed', test: 'above', above: 90 });
  await send([fix(id, 0, 100), fix(id, 10, 100)], 15);
  await send([placeless(id, 40, {}), placeless(id, 70, {}), placeless(id, 100, {})], 105);
  vi.setSystemTime(at(130));
  await runSweeps(at(130));
  expect(await intervalsOfType(id, 'trip')).toEqual([[0, 10]]);
  expect(await alarmIntervals(id, speedAlert)).toEqual([[0, 10]]);
});

it('sweeps the trip but leaves the open sensor alert while the unit keeps sending', async () => {
  const id = 'sweep-heard-open';
  await db.insert(vehicle).values({ id, ident: id, name: id, protocol: 'jt808', trip: TRIP });
  await sensors.createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  const alarmAlert = await madeAlert(id, { kind: 'sensor', sensor: 'Alarm', test: 'on' });
  await send([fix(id, 0, 100, { 'io.alarm': true }), fix(id, 10, 100, { 'io.alarm': true })], 15);
  await send([placeless(id, 40, {}), placeless(id, 70, {}), placeless(id, 100, {})], 105);
  vi.setSystemTime(at(130));
  await runSweeps(at(130));
  expect(await intervalsOfType(id, 'trip')).toEqual([[0, 10]]);
  expect(await alarmIntervals(id, alarmAlert)).toEqual([]);
  await send([fix(id, 140, 100, { 'io.alarm': true })], 145);
  await finish(id);
  expect(await alarmIntervals(id, alarmAlert)).toEqual([[0, 140]]);
});

it('still sweeps a unit whose recent messages are all stamped ahead', async () => {
  const id = 'sweep-ahead';
  await db.insert(vehicle).values({ id, ident: id, name: id, protocol: 'jt808', trip: TRIP });
  await send([fix(id, 0, 100), fix(id, 10, 100)], 15);
  await send([placeless(id, 1_000, {}), placeless(id, 1_100, {})], 35);
  vi.setSystemTime(at(200));
  await runSweeps(at(200));
  expect(await intervalsOfType(id, 'trip')).toEqual([[0, 10]]);
});
