// The seventh review round: a given-up placed thread keeps feeding live, long alert silences reach
// back through their own closed episodes, and decisions use heard messages and sensor values within
// a bounded lookback.
import { randomUUID } from 'node:crypto';
import type { AlertBody, IngestPosition } from '@routly/contract';
import { PglitePreparedQuery } from 'drizzle-orm/pglite';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const inputProbe = vi.hoisted(() => ({
  rows: 0,
  calls: [] as { rows: number; ids: string[] }[],
}));
vi.mock('../ingest/engineInputs.js', async (original) => {
  const real = await original<typeof import('../ingest/engineInputs.js')>();
  return {
    ...real,
    engineInputs: vi.fn(async (...args: Parameters<typeof real.engineInputs>) => {
      const before = inputProbe.rows;
      const out = await real.engineInputs(...args);
      inputProbe.calls.push({
        rows: inputProbe.rows - before,
        ids: args[0].map((entry) => entry.vehicleId),
      });
      return out;
    }),
  };
});

const { db } = await import('../../db/client.js');
const { alert, alertAction, alertFiring, calcState, interval, vehicle, zone } = await import(
  '../../db/schema.js'
);
const { apply, ingestBatch, settleOwed } = await import('../ingest/ingest.js');
const { saveAlert } = await import('./index.js');
const sensors = await import('../sensors/index.js');
const { pendingReplays, requestReplay } = await import('../../adapters/engine/index.js');
const { limits } = await import('../../config/limits.js');
const { runSweeps } = await import('../../jobs/intervals.js');
const { asc, eq, inArray } = await import('drizzle-orm');

const START = Date.UTC(2026, 4, 4, 12, 0, 0);
const S = 1_000;
const at = (second: number) => new Date(START + second * S);
const iso = (second: number) => at(second).toISOString();
const TRIP = {
  movingKmh: 3,
  stillSeconds: 20,
  minMovingSeconds: 5,
  shortestSeconds: 0,
  leastKm: 0,
  gapMinutes: 15,
  idleShortestSeconds: 30,
};
const TASK = { kind: 'task', assignee: null, note: '' } as const;

async function unit(id: string, trip: Record<string, unknown> = TRIP) {
  await db.insert(vehicle).values({ id, ident: id, name: id, protocol: 'jt808', trip });
}

async function made(
  id: string,
  trigger: AlertBody['trigger'],
  timing?: AlertBody['timing'],
  edges: AlertBody['edges'] = ['start', 'end'],
) {
  const saved = await saveAlert(
    {
      name: 'Test',
      level: 'high',
      actions: [TASK],
      edges,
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

const fixed = (
  ident: string,
  second: number,
  params: Record<string, number | string | boolean> = {},
  speed = 50,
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

async function send(positions: IngestPosition[], now: number) {
  vi.setSystemTime(at(now));
  await ingestBatch({
    gateway: 't',
    sentAt: iso(now),
    positions: positions.map((p) => ({ ...p, receivedAt: iso(now) })),
  });
}

const intervalsOf = async (id: string, alertId?: string) =>
  (
    await db
      .select()
      .from(interval)
      .where(eq(interval.vehicleId, id))
      .orderBy(asc(interval.begin), asc(interval.end))
  )
    .filter((row) => alertId === undefined || row.type === `alert-${alertId}`)
    .map((row) => [row.type, (row.begin.getTime() - START) / S, (row.end.getTime() - START) / S]);

const firings = async (alertId: string) =>
  await db
    .select()
    .from(alertFiring)
    .where(eq(alertFiring.alertId, alertId))
    .orderBy(asc(alertFiring.at), asc(alertFiring.edge));

const actionsFor = async (firingId: string) =>
  (
    await db
      .select()
      .from(alertAction)
      .where(inArray(alertAction.firingId, [firingId]))
  ).length;

async function finish(id: string, now: number) {
  for (let n = 0; n < 100 && (await pendingReplays([id])).has(id); n += 1) await runSweeps(at(now));
  vi.setSystemTime(at(now));
  await runSweeps(at(now));
}

const twelveAt120 = (id: string) =>
  Array.from({ length: 12 }, (_, i) => fixed(id, i * 10, { 'io.alarm': false }, 120));

beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('feeds the batch live when the placed thread was given up before its first chunk', async () => {
  const id = 'given-up-placed-live';
  await unit(id);
  await sensors.createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  await made(id, { kind: 'sensor', sensor: 'Alarm', test: 'on' }, { ignoreUnderS: 0 }, ['start']);
  const speed = await made(id, { kind: 'speed', test: 'above', above: 90 }, undefined, ['start']);
  await db.insert(calcState).values({
    deviceKey: id,
    name: 'replay',
    state: { from: iso(0), ask: 'f1', givenUp: true, heard: { from: iso(0) } },
  });
  await send(twelveAt120(id), 115);
  await finish(id, 4_000);
  expect((await intervalsOf(id)).filter(([type]) => type === 'trip')).toHaveLength(1);
  expect((await intervalsOf(id, speed)).length).toBe(1);
  const starts = (await firings(speed)).filter((f) => f.edge === 'start');
  expect(starts).toHaveLength(1);
  expect(starts[0]?.status).toBe('fired');
  expect(await actionsFor(starts[0]?.id ?? '')).toBe(1);
});

it('runs the placed thread once when the heard thread was given up before its first chunk', async () => {
  const id = 'given-up-heard-placed';
  await unit(id);
  await sensors.createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  await made(id, { kind: 'sensor', sensor: 'Alarm', test: 'on' }, { ignoreUnderS: 0 }, ['start']);
  const speed = await made(id, { kind: 'speed', test: 'above', above: 90 }, undefined, ['start']);
  await db.insert(calcState).values({
    deviceKey: id,
    name: 'replay',
    state: { from: iso(0), ask: 'f1-mirror', heard: { givenUp: true } },
  });
  await send(twelveAt120(id), 115);
  await finish(id, 4_000);
  expect((await intervalsOf(id)).filter(([type]) => type === 'trip')).toHaveLength(1);
  expect((await intervalsOf(id, speed)).length).toBe(1);
  const starts = (await firings(speed)).filter((f) => f.edge === 'start');
  expect(starts).toHaveLength(1);
  expect(starts[0]?.status).toBe('fired');
  expect(await actionsFor(starts[0]?.id ?? '')).toBe(1);
});

it('reaches back across an alert own silence longer than the unit gap', async () => {
  const id = 'reach-long-ignore';
  await unit(id, { ...TRIP, gapMinutes: 15 });
  await sensors.createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  const alarm = await made(
    id,
    { kind: 'sensor', sensor: 'Alarm', test: 'on' },
    { ignoreUnderS: 3_600 },
    ['start'],
  );
  await send([placeless(id, 0, { 'io.alarm': true })], 5);
  vi.setSystemTime(at(3_605));
  await runSweeps(at(3_605));
  expect(await intervalsOf(id, alarm)).toEqual([[`alert-${alarm}`, 0, 0]]);
  vi.setSystemTime(at(4_610));
  const { owed } = await apply({
    gateway: 't',
    sentAt: iso(4_610),
    positions: [{ ...placeless(id, 3_000, { 'io.alarm': true }), receivedAt: iso(4_610) }],
  });
  await settleOwed(owed);
  await finish(id, 10_000);
  const starts = (await firings(alarm)).filter((f) => f.edge === 'start');
  expect(starts).toHaveLength(1);
  expect(starts[0]?.status).toBe('fired');
  expect(await actionsFor(starts[0]?.id ?? '')).toBe(1);
  expect(await intervalsOf(id, alarm)).toEqual([[`alert-${alarm}`, 0, 3_000]]);
});

it('rejoins a swept speed alert inside its own silence but not outside it', async () => {
  const id = 'swept-speed-own-silence';
  await unit(id, { ...TRIP, gapMinutes: 1 });
  const trigger = { kind: 'speed', test: 'above', above: 90 } as const;
  const longer = await made(id, trigger, { ignoreUnderS: 600 }, ['start']);
  const shorter = await made(id, trigger, { ignoreUnderS: 30 }, ['start']);
  await send([fixed(id, 0, {}, 120), fixed(id, 10, {}, 120)], 15);
  vi.setSystemTime(at(700));
  await runSweeps(at(700));
  expect(await intervalsOf(id, longer)).toEqual([[`alert-${longer}`, 0, 10]]);
  expect(await intervalsOf(id, shorter)).toEqual([[`alert-${shorter}`, 0, 10]]);

  await send([fixed(id, 570, {}, 120), fixed(id, 580, {}, 120)], 710);
  await finish(id, 2_000);

  expect(await intervalsOf(id, longer)).toEqual([[`alert-${longer}`, 0, 580]]);
  expect(await intervalsOf(id, shorter)).toEqual([
    [`alert-${shorter}`, 0, 10],
    [`alert-${shorter}`, 570, 580],
  ]);
});

/// The gap is 900 s and the still time 120 s: a sweep closes the episode once 910 s have passed, and
/// a batch is late by itself only after 1030 s.
it.each([
  { now: 905, swept: false },
  { now: 960, swept: true },
])('tells a speed episode once when its next fixes come at $now s', async ({ now, swept }) => {
  const id = `swept-speed-at-${now}`;
  await unit(id, { ...TRIP, stillSeconds: 120 });
  const alertId = await made(id, { kind: 'speed', test: 'above', above: 90 }, undefined, ['start']);
  await send([fixed(id, 0, {}, 120), fixed(id, 10, {}, 120)], 15);
  vi.setSystemTime(at(now - 5));
  await runSweeps(at(now - 5));
  expect(await intervalsOf(id, alertId)).toEqual(swept ? [[`alert-${alertId}`, 0, 10]] : []);

  await send([fixed(id, 20, {}, 120), fixed(id, 30, {}, 120), fixed(id, 40)], now);
  expect((await pendingReplays([id])).has(id)).toBe(swept);
  await finish(id, now + 5);

  expect(await intervalsOf(id, alertId)).toEqual([[`alert-${alertId}`, 0, 30]]);
  const told = await db.select().from(alertFiring).where(eq(alertFiring.alertId, alertId));
  expect(told.filter((row) => row.status === 'fired').map((row) => row.at)).toEqual([at(0)]);
});

it('does not ask a swept alert for an unrelated reading it does not hear', async () => {
  const id = 'swept-unheard-reading';
  await unit(id, { ...TRIP, gapMinutes: 15 });
  await sensors.createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  await sensors.createSensor(id, {
    name: 'Temperature',
    type: 'custom',
    formula: 'io.temperature',
  });
  await made(id, { kind: 'sensor', sensor: 'Alarm', test: 'on' }, { ignoreUnderS: 0 }, ['start']);
  const temp = await made(
    id,
    { kind: 'sensor', sensor: 'Temperature', test: 'above', above: 8 },
    { ignoreUnderS: 3_600 },
    ['start'],
  );
  await send([placeless(id, 0, { 'io.alarm': true })], 5);
  await send(
    Array.from({ length: 14 }, (_, i) => placeless(id, 60 + i * 60, { 'io.temperature': 5 })),
    845,
  );
  vi.setSystemTime(at(930));
  await runSweeps(at(930));
  await send([placeless(id, 890, { 'io.temperature': 12 })], 950);
  expect((await pendingReplays([id])).has(id)).toBe(false);
  const starts = (await firings(temp)).filter((f) => f.edge === 'start');
  expect(starts).toHaveLength(1);
  expect(starts[0]?.status).toBe('fired');
  expect(await actionsFor(starts[0]?.id ?? '')).toBe(1);
});

async function telemetryReads<T>(work: () => Promise<T>): Promise<{ value: T; rows: number }> {
  let rows = 0;
  const execute = PglitePreparedQuery.prototype.execute;
  PglitePreparedQuery.prototype.execute = async function (
    this: unknown,
    ...args: Parameters<typeof execute>
  ) {
    const out = await execute.apply(this as never, args);
    const query = (this as { queryString?: string }).queryString ?? '';
    if (/\b(from|join)\s+"telemetry"/i.test(query)) {
      const result = out as unknown;
      const count = Array.isArray(result)
        ? result.length
        : (((result as { rows?: unknown[] } | undefined)?.rows?.length ?? 0) as number);
      rows += count;
      inputProbe.rows += count;
    }
    return out;
  } as typeof execute;
  try {
    return { value: await work(), rows };
  } finally {
    PglitePreparedQuery.prototype.execute = execute;
  }
}

async function sweptUnit(id: string, extra?: () => Promise<void>) {
  await unit(id, { ...TRIP, gapMinutes: 15 });
  await sensors.createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  await sensors.createSensor(id, {
    name: 'Temperature',
    type: 'custom',
    formula: 'io.temperature',
  });
  await made(id, { kind: 'sensor', sensor: 'Alarm', test: 'on' }, { ignoreUnderS: 0 }, ['start']);
  await send([placeless(id, 0, { 'io.alarm': true })], 5);
  if (extra) await extra();
  vi.setSystemTime(at(950));
  await runSweeps(at(950));
  await apply({
    gateway: 't',
    sentAt: iso(90_305),
    positions: Array.from({ length: 1_500 }, (_, i) => ({
      ...placeless(id, 60 + i * 60, { 'io.temperature': 5 }),
      receivedAt: iso(90_305),
    })),
  });
}

it('reads only the batch messages before deciding a swept alert', async () => {
  const id = 'decision-window';
  await sweptUnit(id);
  const first = await telemetryReads(() =>
    send(
      [placeless(id, 30, { 'io.alarm': true }), placeless(id, 90_300, { 'io.temperature': 5 })],
      90_310,
    ),
  );
  expect(first.rows).toBeLessThanOrEqual(10);
});

it('reads only the batch messages before deciding a swept alert on a prev sensor', async () => {
  const id = 'decision-prev-window';
  await sweptUnit(id, async () => {
    await sensors.createSensor(id, {
      name: 'Previous',
      type: 'custom',
      formula: 'prev(io.temperature)',
    });
    await made(
      id,
      { kind: 'sensor', sensor: 'Previous', test: 'above', above: 1 },
      { ignoreUnderS: 0 },
      ['start'],
    );
  });
  const first = await telemetryReads(() =>
    send(
      [placeless(id, 30, { 'io.alarm': true }), placeless(id, 90_300, { 'io.temperature': 12 })],
      90_310,
    ),
  );
  expect(first.rows).toBeLessThanOrEqual(12);
});

it('keeps the live memory untouched when deciding with a changed alert that never had a value', async () => {
  const id = 'changed-live-memory';
  await unit(id, { ...TRIP, gapMinutes: 15 });
  await sensors.createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  await sensors.createSensor(id, { name: 'Never', type: 'custom', formula: 'io.never' });
  await made(id, { kind: 'sensor', sensor: 'Alarm', test: 'on' }, { ignoreUnderS: 0 }, ['start']);
  await made(id, { kind: 'sensor', sensor: 'Never', test: 'changed', by: 1 }, { ignoreUnderS: 0 }, [
    'start',
  ]);
  vi.setSystemTime(at(0));
  await apply({
    gateway: 't',
    sentAt: iso(0),
    positions: Array.from({ length: 1_500 }, (_, i) => ({
      ...placeless(id, -90_000 + i * 60, { 'io.temperature': 5 }),
      receivedAt: iso(0),
    })),
  });
  await send([placeless(id, 0, { 'io.alarm': true })], 5);
  vi.setSystemTime(at(950));
  await runSweeps(at(950));
  inputProbe.calls = [];
  await telemetryReads(() => send([fixed(id, 30, { 'io.alarm': true }), fixed(id, 1_010)], 1_015));
  const calls = inputProbe.calls.filter((call) => call.ids.includes(id));
  expect(calls.length).toBeGreaterThan(0);
  expect(calls.every((call) => call.rows <= 12)).toBe(true);
});

it('keeps a changed alert right after a decision read compared with one pass', async () => {
  const liveId = 'changed-live';
  const refId = 'changed-ref';
  for (const id of [liveId, refId]) {
    await unit(id, { ...TRIP, gapMinutes: 15 });
    await sensors.createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
    await sensors.createSensor(id, { name: 'Temp', type: 'custom', formula: 'io.temperature' });
  }
  const liveAlarm = await made(
    liveId,
    { kind: 'sensor', sensor: 'Alarm', test: 'on' },
    { ignoreUnderS: 0 },
    ['start'],
  );
  const liveChanged = await made(
    liveId,
    { kind: 'sensor', sensor: 'Temp', test: 'changed', by: 30 },
    { ignoreUnderS: 0 },
    ['start'],
  );
  await made(refId, { kind: 'sensor', sensor: 'Alarm', test: 'on' }, { ignoreUnderS: 0 }, [
    'start',
  ]);
  const refChanged = await made(
    refId,
    { kind: 'sensor', sensor: 'Temp', test: 'changed', by: 30 },
    { ignoreUnderS: 0 },
    ['start'],
  );
  await send([placeless(liveId, 0, { 'io.alarm': true, 'io.temperature': 10 })], 5);
  await apply({
    gateway: 't',
    sentAt: iso(150),
    positions: [60, 120].map((second) => ({
      ...placeless(liveId, second, { 'io.temperature': second === 60 ? 20 : 35 }),
      receivedAt: iso(150),
    })),
  });
  vi.setSystemTime(at(950));
  await runSweeps(at(950));
  await send(
    [placeless(liveId, 30, { 'io.alarm': true }), placeless(liveId, 1_000, { 'io.alarm': false })],
    1_015,
  );
  await send([placeless(liveId, 1_030, { 'io.temperature': 60 })], 1_035);
  await finish(liveId, 4_000);
  expect((await firings(liveAlarm)).filter((f) => f.edge === 'start').length).toBeGreaterThan(0);

  await apply({
    gateway: 't',
    sentAt: iso(150),
    positions: [
      { ...placeless(refId, 0, { 'io.alarm': true, 'io.temperature': 10 }), receivedAt: iso(5) },
      { ...placeless(refId, 30, { 'io.alarm': true }), receivedAt: iso(1_015) },
      { ...placeless(refId, 60, { 'io.temperature': 20 }), receivedAt: iso(150) },
      { ...placeless(refId, 120, { 'io.temperature': 35 }), receivedAt: iso(150) },
      { ...placeless(refId, 1_000, { 'io.alarm': false }), receivedAt: iso(1_015) },
      { ...placeless(refId, 1_030, { 'io.temperature': 60 }), receivedAt: iso(1_035) },
    ],
  });
  await requestReplay(refId, at(0));
  await finish(refId, 4_000);
  const changedOf = async (alertId: string) =>
    (await firings(alertId))
      .filter((one) => one.edge === 'start')
      .map((one) => one.at.toISOString());
  expect(await changedOf(liveChanged)).toEqual(await changedOf(refChanged));
});

/// Swept a hundred seconds after the last alarm its episode is still open; swept a thousand after, it
/// is closed, and only then does the batch ask which alert hears each of its messages.
it.each([
  ['changed', 100],
  ['prev', 100],
  ['changed', 1_000],
  ['prev', 1_000],
] as const)(
  'bounds the decision read for 50 late messages over 5,000 stored ones (%s, swept after %i s)',
  async (kind, sweptAfter) => {
    const id = `decision-bound-${kind}-${sweptAfter}`;
    await unit(id, { ...TRIP, gapMinutes: 15 });
    await sensors.createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
    const alarm = await made(
      id,
      { kind: 'sensor', sensor: 'Alarm', test: 'on' },
      { ignoreUnderS: 0 },
      ['start'],
    );
    if (kind === 'changed') {
      await sensors.createSensor(id, { name: 'Never', type: 'custom', formula: 'io.never' });
      await made(
        id,
        { kind: 'sensor', sensor: 'Never', test: 'changed', by: 1 },
        { ignoreUnderS: 0 },
        ['start'],
      );
    } else {
      await sensors.createSensor(id, {
        name: 'Previous',
        type: 'custom',
        formula: 'prev(io.missing)',
      });
      await made(
        id,
        { kind: 'sensor', sensor: 'Previous', test: 'above', above: 1 },
        { ignoreUnderS: 0 },
        ['start'],
      );
    }
    await send([placeless(id, 0, { 'io.alarm': true })], 5);
    vi.setSystemTime(at(300_000));
    await apply({
      gateway: 't',
      sentAt: iso(300_000),
      positions: Array.from({ length: 4_998 }, (_, i) => ({
        ...placeless(id, 60 + i * 60, { 'io.temperature': 5 }),
        receivedAt: iso(300_000),
      })),
    });
    await send([placeless(id, 300_000, { 'io.alarm': true })], 300_005);
    vi.setSystemTime(at(300_000 + sweptAfter));
    await runSweeps(at(300_000 + sweptAfter));
    const alarms = (await intervalsOf(id, alarm)).filter(([, begin]) => begin === 300_000);
    expect(alarms).toHaveLength(sweptAfter === 1_000 ? 1 : 0);
    const measured = await telemetryReads(() =>
      send(
        Array.from({ length: 50 }, (_, i) =>
          placeless(id, 300_001 + i, { 'io.alarm': true, 'io.temperature': 5 }),
        ),
        300_100 + sweptAfter,
      ),
    );
    if (kind === 'changed') expect(measured.rows).toBeLessThanOrEqual(200);
    else expect(measured.rows).toBeLessThanOrEqual(limits.sensors.lookBackPageMost + 200);
  },
  30_000,
);

it('keeps a swept alert decision when another unit uses the whole lookback budget', async () => {
  const setup = async (id: string) => {
    await unit(id, { ...TRIP, gapMinutes: 15 });
    await sensors.createSensor(id, { name: 'Temp', type: 'custom', formula: 'io.temperature' });
    await sensors.createSensor(id, {
      name: 'Previous',
      type: 'custom',
      formula: 'prev(io.temperature)',
    });
    const alertId = await made(
      id,
      { kind: 'sensor', sensor: 'Previous', test: 'above', above: 1 },
      { ignoreUnderS: 0 },
      ['start', 'end'],
    );
    await send(
      [placeless(id, -60, { 'io.temperature': 10 }), placeless(id, 0, { 'io.temperature': 10 })],
      5,
    );
    return alertId;
  };
  await setup('budget-burner');
  const shared = await setup('budget-shared');
  const control = await setup('budget-control');
  vi.setSystemTime(at(950));
  await runSweeps(at(950));
  const most = limits.sensors.lookBackPageMost;
  (limits.sensors as { lookBackPageMost: number }).lookBackPageMost = 2;
  inputProbe.calls = [];
  try {
    await send([placeless('budget-burner', 899), placeless('budget-shared', 900)], 960);
  } finally {
    (limits.sensors as { lookBackPageMost: number }).lookBackPageMost = most;
  }
  expect(inputProbe.calls.flatMap((call) => call.ids)).toContain('budget-shared');
  inputProbe.calls = [];
  await send([placeless('budget-control', 900)], 960);
  expect(inputProbe.calls.flatMap((call) => call.ids)).not.toContain('budget-control');

  const sharedRow = (await pendingReplays(['budget-shared'])).get('budget-shared');
  const controlRow = (await pendingReplays(['budget-control'])).get('budget-control');
  expect(sharedRow).toBeDefined();
  expect(sharedRow?.from).toBe(controlRow?.from);
  expect(sharedRow?.heardOnly).toBe(controlRow?.heardOnly);

  for (const id of ['budget-burner', 'budget-shared', 'budget-control']) await finish(id, 4_000);
  const spans = async (id: string, alertId: string) =>
    (await intervalsOf(id, alertId)).map(([, begin, end]) => [begin, end]);
  expect(await spans('budget-shared', shared)).toEqual(await spans('budget-control', control));
  expect(await spans('budget-shared', shared)).toEqual([[0, 900]]);
  const firingKeys = async (alertId: string) =>
    (await firings(alertId)).map((one) => [one.edge, (one.at.getTime() - START) / S, one.status]);
  expect(await firingKeys(shared)).toEqual(await firingKeys(control));
  expect((await firingKeys(shared)).filter(([edge]) => edge === 'start')).toHaveLength(1);
}, 30_000);

const run = (id: string, from: number, to: number, speed = 50) =>
  Array.from({ length: Math.floor((to - from) / 10) + 1 }, (_, i) =>
    fixed(id, from + i * 10, {}, speed),
  );

/// The spans and fired starts the live path left, checked against one recompute over everything.
async function matchesRecompute(id: string, alertId: string) {
  const seen = async () => ({
    spans: (await intervalsOf(id, alertId)).map(([, begin, end]) => [begin, end]),
    starts: (await firings(alertId))
      .filter((f) => f.edge === 'start' && f.status === 'fired')
      .map((f) => (f.at.getTime() - START) / S),
  });
  const live = await seen();
  await requestReplay(id, at(0));
  await finish(id, 10_000);
  expect(await seen()).toEqual(live);
  return live;
}

/// A trip alert ignores 3,000 s on a unit whose gap is 15 minutes. The sweep at 4,200 s closes the
/// episode at 100 s; driving again at 2,000 s lies inside that silence and rejoins it.
it('rejoins a swept trip alert inside its own silence and matches a whole recompute', async () => {
  const id = 'swept-trip-own-silence';
  await unit(id, { ...TRIP, gapMinutes: 15 });
  const alertId = await made(id, { kind: 'trip' }, { ignoreUnderS: 3_000 }, ['start']);
  await send(run(id, 0, 100), 105);
  vi.setSystemTime(at(4_200));
  await runSweeps(at(4_200));
  await send(run(id, 2_000, 2_100), 4_210);
  await finish(id, 10_000);
  const live = await matchesRecompute(id, alertId);
  expect(live.starts).toHaveLength(1);
  expect(live.spans).toHaveLength(1);
}, 30_000);

it('rejoins a swept stopped alert inside its own silence and matches a whole recompute', async () => {
  const id = 'swept-stopped-own-silence';
  await unit(id, { ...TRIP, gapMinutes: 15 });
  const alertId = await made(id, { kind: 'stopped' }, { ignoreUnderS: 3_000 }, ['start']);
  await send(run(id, 0, 100, 0), 105);
  vi.setSystemTime(at(4_200));
  await runSweeps(at(4_200));
  await send(run(id, 2_000, 2_100, 0), 4_210);
  await finish(id, 10_000);
  const live = await matchesRecompute(id, alertId);
  expect(live.starts).toHaveLength(1);
  expect(live.spans).toHaveLength(1);
}, 30_000);

it('rejoins a swept idle alert inside its own silence and matches a whole recompute', async () => {
  const id = 'swept-idle-own-silence';
  await unit(id, { ...TRIP, gapMinutes: 15 });
  const alertId = await made(id, { kind: 'idle' }, { ignoreUnderS: 3_000 }, ['start']);
  await send(run(id, 0, 100, 0), 105);
  vi.setSystemTime(at(4_200));
  await runSweeps(at(4_200));
  await send(run(id, 2_000, 2_100, 0), 4_210);
  await finish(id, 10_000);
  const live = await matchesRecompute(id, alertId);
  expect(live.starts).toHaveLength(1);
  expect(live.spans).toHaveLength(1);
}, 30_000);

it('rejoins a swept zone alert inside its own silence and matches a whole recompute', async () => {
  const id = 'swept-zone-own-silence';
  await unit(id, { ...TRIP, gapMinutes: 15 });
  const zoneId = randomUUID();
  await db.insert(zone).values({
    id: zoneId,
    name: `Zone ${id}`,
    kind: 'circle',
    centerLat: 59.34,
    centerLon: 18.06,
    radiusM: 10_000,
    colour: '#336699',
  });
  const alertId = await made(
    id,
    { kind: 'zone', zoneIds: [zoneId], groupIds: [], inside: true },
    { ignoreUnderS: 3_000 },
    ['start'],
  );
  await send(run(id, 0, 100), 105);
  vi.setSystemTime(at(4_200));
  await runSweeps(at(4_200));
  await send(run(id, 2_000, 2_100), 4_210);
  await finish(id, 10_000);
  const live = await matchesRecompute(id, alertId);
  expect(live.starts).toHaveLength(1);
  expect(live.spans).toHaveLength(1);
}, 30_000);

/// Driving at 3,200 s is more than the alert's 3,000 s silence past the episode end at 100 s.
it('starts a new swept trip episode outside its own silence and matches a whole recompute', async () => {
  const id = 'swept-trip-outside-silence';
  await unit(id, { ...TRIP, gapMinutes: 15 });
  const alertId = await made(id, { kind: 'trip' }, { ignoreUnderS: 3_000 }, ['start']);
  await send(run(id, 0, 100), 105);
  vi.setSystemTime(at(4_200));
  await runSweeps(at(4_200));
  await send(run(id, 3_200, 3_300), 4_210);
  await finish(id, 10_000);
  const live = await matchesRecompute(id, alertId);
  expect(live.starts).toHaveLength(2);
  expect(live.spans).toHaveLength(2);
}, 30_000);
