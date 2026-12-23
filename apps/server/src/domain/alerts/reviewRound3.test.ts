// The third review round: stale pending sensor starts are dropped live, in recompute, history and
// sweep, and heard-state reads are one batch call rather than one call per unit.
import type { AlertBody, IngestPosition } from '@routly/contract';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { db } = await import('../../db/client.js');
const { alert, alertFiring, calcState, interval, vehicle } = await import('../../db/schema.js');
const { apply, ingestBatch } = await import('../ingest/ingest.js');
const { saveAlert, testAlert } = await import('./index.js');
const sensors = await import('../sensors/index.js');
const { jobContext, pendingReplays, requestReplay } = await import(
  '../../adapters/engine/index.js'
);
const { runSweeps } = await import('../../jobs/intervals.js');
const { asc, eq, inArray } = await import('drizzle-orm');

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
const WAIT_TRIP = { ...TRIP, gapMinutes: 15 };
const TASK = { kind: 'task', assignee: null, note: '' } as const;

async function unit(id: string, trip: Record<string, unknown> = TRIP) {
  await db.insert(vehicle).values({ id, ident: id, name: id, protocol: 'jt808', trip });
}

async function made(id: string, trigger: AlertBody['trigger'], timing?: AlertBody['timing']) {
  const saved = await saveAlert(
    {
      name: 'Test',
      level: 'high',
      actions: [TASK],
      edges: ['start', 'end'],
      units: { unitIds: [id], groupIds: [] },
      trigger,
      ...(timing ? { timing } : {}),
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

const intervalsOf = async (id: string, alertId: string) =>
  (
    await db
      .select()
      .from(interval)
      .where(eq(interval.vehicleId, id))
      .orderBy(asc(interval.begin), asc(interval.end))
  )
    .filter((row) => row.type === `alert-${alertId}`)
    .map((row) => [(row.begin.getTime() - START) / S, (row.end.getTime() - START) / S]);

const firings = async (alertId: string) =>
  await db
    .select()
    .from(alertFiring)
    .where(eq(alertFiring.alertId, alertId))
    .orderBy(asc(alertFiring.at), asc(alertFiring.edge));

async function finish(id: string, now: number) {
  for (let n = 0; n < 100 && (await pendingReplays([id])).has(id); n += 1) await runSweeps(at(now));
  vi.setSystemTime(at(now));
  await runSweeps(at(now));
}

beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('drops a stale pending start live, in recompute and in history', async () => {
  const timing = { forAtLeastS: 300, ignoreUnderS: 0 };
  const trigger: AlertBody['trigger'] = { kind: 'sensor', sensor: 'Alarm', test: 'on' };
  const id = 'pending-live';
  await unit(id, WAIT_TRIP);
  await sensors.createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  const alarm = await made(id, trigger, timing);
  const messages = [
    placeless(id, 0, { 'io.alarm': true }),
    placeless(id, 10_800, { 'io.alarm': true }),
    placeless(id, 11_101, { 'io.alarm': true }),
  ];
  await send([messages[0]!], 5);
  await send([messages[1]!], 10_805);
  expect(await intervalsOf(id, alarm)).toEqual([]);
  expect(await firings(alarm)).toEqual([]);
  await send([messages[2]!], 11_106);
  await finish(id, 13_000);
  expect(await intervalsOf(id, alarm)).toEqual([[10_800, 11_101]]);
  expect(
    (await firings(alarm)).filter((f) => f.edge === 'start').map((f) => f.at.getTime()),
  ).toEqual([at(11_101).getTime()]);

  const refId = 'pending-ref';
  await unit(refId, WAIT_TRIP);
  await sensors.createSensor(refId, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  const ref = await made(refId, trigger, timing);
  vi.setSystemTime(at(13_000));
  await apply({
    gateway: 't',
    sentAt: iso(13_000),
    positions: messages.map((p) => ({ ...p, ident: refId, receivedAt: iso(13_000) })),
  });
  await requestReplay(refId, new Date(0));
  await finish(refId, 13_000);
  expect(await intervalsOf(refId, ref)).toEqual([[10_800, 11_101]]);

  const tested = await testAlert(ref, refId, 1, at(13_000));
  if (!tested || 'error' in tested) throw new Error(JSON.stringify(tested));
  expect(tested.firings.filter((f) => f.edge === 'start').map((f) => f.at)).toEqual([iso(11_101)]);
});

it('keeps a pending start while the alert keeps hearing within the threshold', async () => {
  const id = 'pending-held';
  await unit(id);
  await sensors.createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  const alarm = await made(
    id,
    { kind: 'sensor', sensor: 'Alarm', test: 'on' },
    { forAtLeastS: 69, ignoreUnderS: 0 },
  );
  await send([placeless(id, 0, { 'io.alarm': true })], 5);
  await send([placeless(id, 30, { 'io.alarm': true })], 35);
  await send([placeless(id, 70, { 'io.alarm': true })], 75);
  await finish(id, 200);
  expect(await intervalsOf(id, alarm)).toEqual([[0, 70]]);
  expect(
    (await firings(alarm)).filter((f) => f.edge === 'start').map((f) => f.at.getTime()),
  ).toEqual([at(70).getTime()]);
});

it('drops only the stale pending alert on the unit', async () => {
  const id = 'pending-other';
  await unit(id);
  await sensors.createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  await sensors.createSensor(id, {
    name: 'Temperature',
    type: 'custom',
    formula: 'io.temperature',
  });
  await made(
    id,
    { kind: 'sensor', sensor: 'Alarm', test: 'on' },
    { forAtLeastS: 300, ignoreUnderS: 0 },
  );
  const temp = await made(
    id,
    { kind: 'sensor', sensor: 'Temperature', test: 'above', above: 8 },
    { forAtLeastS: 69, ignoreUnderS: 0 },
  );
  await send([placeless(id, 0, { 'io.alarm': true })], 5);
  await send([placeless(id, 70, { 'io.temperature': 12 })], 75);
  await send([placeless(id, 100, { 'io.alarm': true, 'io.temperature': 12 })], 105);
  await send([placeless(id, 140, { 'io.temperature': 12 })], 145);
  await finish(id, 300);
  expect(await intervalsOf(id, temp)).toEqual([[70, 140]]);
  expect(
    (await firings(temp)).filter((f) => f.edge === 'start').map((f) => f.at.getTime()),
  ).toEqual([at(140).getTime()]);
});

it('drops stale pending starts on a sweep, leaving fresh pending starts alone', async () => {
  const id = 'pending-sweep';
  await unit(id, WAIT_TRIP);
  await sensors.createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  await sensors.createSensor(id, {
    name: 'Temperature',
    type: 'custom',
    formula: 'io.temperature',
  });
  const alarm = await made(
    id,
    { kind: 'sensor', sensor: 'Alarm', test: 'on' },
    { forAtLeastS: 300, ignoreUnderS: 0 },
  );
  const temp = await made(
    id,
    { kind: 'sensor', sensor: 'Temperature', test: 'above', above: 8 },
    { forAtLeastS: 300, ignoreUnderS: 0 },
  );
  await send([placeless(id, 0, { 'io.alarm': true })], 5);
  await send([placeless(id, 500, { 'io.temperature': 12 })], 505);
  vi.setSystemTime(at(1_000));
  await runSweeps(at(1_000));
  const rows = await db
    .select()
    .from(calcState)
    .where(inArray(calcState.name, [`interval:alert-${alarm}`, `interval:alert-${temp}`]));
  const byName = new Map(
    rows.map((row) => [row.name, row.state as Record<string, { pendingSince?: string }>]),
  );
  expect(
    Object.values(byName.get(`interval:alert-${alarm}`) ?? {}).some((part) => part.pendingSince),
  ).toBe(false);
  expect(
    Object.values(byName.get(`interval:alert-${temp}`) ?? {}).some((part) => part.pendingSince),
  ).toBe(true);
});

it('reads heard states once for a batch regardless of how many units it holds', async () => {
  const batch = Array.from({ length: 20 }, (_, i) => `batch-state-${i}`);
  const single = 'batch-state-single';
  for (const id of [...batch, single]) {
    await unit(id);
    await sensors.createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
    await sensors.createSensor(id, {
      name: 'Temperature',
      type: 'custom',
      formula: 'io.temperature',
    });
    await made(id, { kind: 'sensor', sensor: 'Alarm', test: 'on' });
    await made(id, { kind: 'sensor', sensor: 'Temperature', test: 'above', above: 8 });
  }
  const spy = vi.spyOn(jobContext.states, 'getBatch');
  await send(
    batch.map((id) => placeless(id, 10, { 'io.alarm': true, 'io.temperature': 12 })),
    20,
  );
  const twenty = spy.mock.calls.length;
  spy.mockClear();
  await send([placeless(single, 30, { 'io.alarm': true, 'io.temperature': 12 })], 40);
  const one = spy.mock.calls.length;
  expect({ twenty, one }).toEqual({ twenty: one, one });
});
