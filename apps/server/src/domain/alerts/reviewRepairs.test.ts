// The late-thread review fixes: what the live feed did not judge is remembered per thread, a
// heard recompute that turns full keeps its cursor, a heard-held unit reads only its fixes, the
// in-time read bounds the clock, and a heard-only row still has its placed intervals swept.
import type { AlertBody, IngestPosition } from '@routly/contract';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('../ingest/engineInputs.js', async (original) => {
  const real = await original<typeof import('../ingest/engineInputs.js')>();
  return { ...real, engineInputs: vi.fn(real.engineInputs) };
});

const { db } = await import('../../db/client.js');
const { alert, alertAction, alertFiring, interval, vehicle } = await import('../../db/schema.js');
const { ingestBatch, apply } = await import('../ingest/ingest.js');
const { engineInputs } = await import('../ingest/engineInputs.js');
const { saveAlert } = await import('./index.js');
const sensors = await import('../sensors/index.js');
const { limits } = await import('../../config/limits.js');
const { pendingReplays, requestReplay, runReplays } = await import(
  '../../adapters/engine/index.js'
);
const { runSweeps } = await import('../../jobs/intervals.js');
const { asc, eq } = await import('drizzle-orm');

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
  const saved = await saveAlert(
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

async function sendLate(positions: IngestPosition[], now: Date) {
  vi.setSystemTime(now);
  await ingestBatch({
    gateway: 't',
    sentAt: now.toISOString(),
    positions: positions.map((p) => ({ ...p, receivedAt: now.toISOString() })),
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

const tripIntervals = async (id: string) =>
  (
    await db
      .select()
      .from(interval)
      .where(eq(interval.vehicleId, id))
      .orderBy(asc(interval.begin), asc(interval.end))
  )
    .filter((row) => row.type === 'trip')
    .map((row) => [(row.begin.getTime() - START) / S, (row.end.getTime() - START) / S]);

const allActions = async (alertId: string) => {
  const rows = await firings(alertId);
  if (rows.length === 0) return [];
  return (
    await db
      .select()
      .from(alertAction)
      .where(eq(alertAction.firingId, rows[0]?.id ?? ''))
  ).length;
};

async function finish(id: string, now: number) {
  for (let n = 0; n < 100 && (await pendingReplays([id])).has(id); n += 1)
    await runReplays(at(now));
  vi.setSystemTime(at(now));
  await runSweeps(at(now));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  Object.assign(limits.units, { replayImmediateBatchMessages: 0 });
  vi.mocked(engineInputs).mockClear();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('fires and acts on a late placeless alarm after a late fix and one live message', async () => {
  const id = 'repair-late-alarm';
  await unit(id);
  await sensors.createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  const alarm = await made(
    {
      trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' },
      edges: ['start'],
    },
    id,
  );
  await send([fix(id, 200, 50, { 'io.alarm': false })], 205);
  await sendLate([placeless(id, 50, { 'io.alarm': true })], at(210));
  expect((await pendingReplays([id])).get(id)?.heardOnly).toBe(true);

  await sendLate([fix(id, 100, 50, { 'io.alarm': false })], at(215));
  expect((await pendingReplays([id])).get(id)?.heardOnly).toBeUndefined();

  await send([fix(id, 300, 50, { 'io.alarm': false })], 305);
  vi.setSystemTime(at(310));
  await runSweeps(at(310));
  expect((await pendingReplays([id])).has(id)).toBe(false);
  expect(await seen(alarm)).toEqual([['start', 50, 'fired']]);
  expect(await allActions(alarm)).toBe(1);
});

it('does not act twice when the placed thread fired a speed alert live in a heard-only batch', async () => {
  const id = 'repair-speed-live';
  await unit(id, { ...TRIP, gapMinutes: 15 });
  await sensors.createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  await made(
    {
      trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' },
      edges: ['start'],
    },
    id,
  );
  const speed = await made(
    {
      trigger: { kind: 'speed', test: 'above', above: 90 },
      timing: { forAtLeastS: 0, ignoreUnderS: 0 },
      edges: ['start'],
    },
    id,
  );
  await send([fix(id, 0, 50, { 'io.alarm': false })], 5);
  await send([placeless(id, 100, { 'io.alarm': false })], 105);
  await sendLate([placeless(id, 20, { 'io.alarm': false })], at(110));
  expect((await pendingReplays([id])).get(id)?.heardOnly).toBe(true);

  await sendLate([fix(id, 50, 100, { 'io.alarm': false })], at(115));
  expect(await seen(speed)).toEqual([['start', 50, 'fired']]);
  expect((await pendingReplays([id])).get(id)?.heardOnly).toBe(true);

  await sendLate([fix(id, 30, 50, { 'io.alarm': false })], at(120));
  expect((await pendingReplays([id])).get(id)?.heardOnly).toBeUndefined();
  vi.setSystemTime(at(130));
  await runSweeps(at(130));
  expect((await pendingReplays([id])).has(id)).toBe(false);
  expect(await seen(speed)).toEqual([['start', 50, 'fired']]);
  expect(await allActions(speed)).toBe(1);
});

it('keeps a sensor episode after a begun heard-only row turns full', async () => {
  const id = 'repair-heard-cursor';
  const h = 3_600;
  await unit(id);
  await sensors.createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  const alarm = await made({ trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' } }, id);
  await send([placeless(id, 8 * h, { 'io.alarm': true })], 8 * h + 5);
  vi.setSystemTime(at(13 * h + 5));
  await apply({
    gateway: 't',
    sentAt: at(13 * h + 5).toISOString(),
    positions: [
      placeless(id, 9 * h, { 'io.alarm': false }),
      placeless(id, 10 * h, { 'io.alarm': false }),
      placeless(id, 11 * h, { 'io.alarm': true }),
      placeless(id, 11 * h + 20, { 'io.alarm': true }),
      placeless(id, 11 * h + 30, { 'io.alarm': false }),
      fix(id, 13 * h, 50, { 'io.alarm': false }),
    ].map((p) => ({ ...p, receivedAt: at(13 * h + 5).toISOString() })),
  });
  await requestReplay(id, at(12 * h), undefined, true);

  const units = limits.units as { replayChunk: number; replayChunksPerSweep: number };
  const [chunk, turns] = [units.replayChunk, units.replayChunksPerSweep];
  try {
    units.replayChunk = 3;
    units.replayChunksPerSweep = 1;
    await runReplays(at(12 * h + 5));
    const row = (await pendingReplays([id])).get(id);
    expect(row?.heardOnly).toBe(true);
    expect(row?.heard?.next).toBe(iso(10 * h));
    await sendLate([fix(id, 12 * h + 30 * 60, 50, { 'io.alarm': false })], at(13 * h + 10));
    expect((await pendingReplays([id])).get(id)?.heardOnly).toBeUndefined();
    units.replayChunksPerSweep = 100;
    for (let n = 0; n < 100 && (await pendingReplays([id])).has(id); n += 1)
      await runSweeps(at(13 * h + 10));
  } finally {
    units.replayChunk = chunk;
    units.replayChunksPerSweep = turns;
  }
  expect((await pendingReplays([id])).has(id)).toBe(false);
  expect(await alarmIntervals(id, alarm)).toEqual([
    [8 * h, 8 * h],
    [11 * h, 11 * h + 20],
  ]);
});

it('reads only the fixes for a heard-held unit and still feeds its placed thread', async () => {
  const id = 'repair-heard-held';
  await unit(id);
  await sensors.createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  await made({ trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' } }, id);
  const speed = await made(
    {
      trigger: { kind: 'speed', test: 'above', above: 90 },
      timing: { forAtLeastS: 0, ignoreUnderS: 0 },
      edges: ['start'],
    },
    id,
  );
  await send([fix(id, 1_000, 50, { 'io.alarm': false })], 1_005);
  vi.mocked(engineInputs).mockClear();
  await sendLate(
    [placeless(id, 500, { 'io.alarm': false }), fix(id, 1_005, 100, { 'io.alarm': false })],
    at(1_010),
  );
  const reads = vi
    .mocked(engineInputs)
    .mock.calls.flatMap((call) => call[0].filter((entry) => entry.vehicleId === id));
  expect(reads.map((entry) => entry.messages.map((m) => m.timestamp.getTime()))).toEqual([
    [at(1_005).getTime()],
  ]);
  expect(await seen(speed)).toEqual([['start', 1_005, 'fired']]);
  expect((await pendingReplays([id])).get(id)?.heardOnly).toBe(true);
});

it('sweeps a sensor alert at its own last reading with many rows stamped ahead', async () => {
  const id = 'repair-ahead-window';
  await unit(id);
  await sensors.createSensor(id, {
    name: 'Temperature',
    type: 'custom',
    formula: 'io.temperature',
  });
  const alarm = await made(
    { trigger: { kind: 'sensor', sensor: 'Temperature', test: 'above', above: 8 } },
    id,
  );
  await send([placeless(id, 0, { 'io.temperature': 12 })], 5);
  await send([placeless(id, 30, { 'io.alarm': true })], 35);
  await send([placeless(id, 60, { 'io.alarm': true })], 65);
  await send(
    Array.from({ length: 60 }, (_, i) => placeless(id, 100_000 + i * 10, { 'io.alarm': true })),
    70,
  );
  vi.setSystemTime(at(90));
  await runSweeps(at(90));
  await send([placeless(id, 100, { 'io.temperature': 9 })], 105);
  await finish(id, 200);
  expect(await alarmIntervals(id, alarm)).toEqual([
    [0, 0],
    [100, 100],
  ]);
});

it('sweeps a trip while a heard-only row still waits after its chunk', async () => {
  const id = 'repair-heard-only-sweep';
  await unit(id);
  await sensors.createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  const alarm = await made({ trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' } }, id);
  await send([fix(id, 0, 50, { 'io.alarm': true }), fix(id, 10, 50, { 'io.alarm': true })], 15);
  await send([placeless(id, 20, { 'io.alarm': true })], 25);
  await send([fix(id, 15, 50, { 'io.alarm': true })], 30);
  const waiting = (await pendingReplays([id])).get(id);
  expect(waiting?.heardOnly).toBe(true);

  const units = limits.units as { replayChunk: number; replayChunksPerSweep: number };
  const [chunk, turns] = [units.replayChunk, units.replayChunksPerSweep];
  try {
    units.replayChunk = 1;
    units.replayChunksPerSweep = 1;
    vi.setSystemTime(at(200));
    await runSweeps(at(200));
    expect((await pendingReplays([id])).get(id)?.heardOnly).toBe(true);
    expect(await tripIntervals(id)).toEqual([[0, 15]]);
    expect(await alarmIntervals(id, alarm)).toEqual([]);
    units.replayChunk = chunk;
    units.replayChunksPerSweep = turns;
    await finish(id, 400);
  } finally {
    units.replayChunk = chunk;
    units.replayChunksPerSweep = turns;
  }
});
