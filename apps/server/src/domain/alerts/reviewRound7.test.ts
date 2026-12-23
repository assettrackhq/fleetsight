// The seventh review round: a given-up placed thread keeps feeding live, one failing unit does not
// stop the batch, refused immediate reads are charged and not repeated, long alert silences reach
// back through their own closed episodes, and decisions use heard messages and sensor values.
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
const { alert, alertAction, alertFiring, calcState, interval, vehicle } = await import(
  '../../db/schema.js'
);
const { apply, ingestBatch, settleOwed } = await import('../ingest/ingest.js');
const { saveAlert } = await import('./index.js');
const sensors = await import('../sensors/index.js');
const { pendingReplays, replayImmediate, requestReplay, storedFixes, storedMessages } =
  await import('../../adapters/engine/index.js');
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

it('keeps other units live when one immediate measuring read throws', async () => {
  const bad = 'measure-throws';
  const good = 'measure-good';
  const goodAlert = await (async () => {
    await unit(good);
    await sensors.createSensor(good, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
    return made(good, { kind: 'sensor', sensor: 'Alarm', test: 'on' }, { ignoreUnderS: 0 }, [
      'start',
    ]);
  })();
  await unit(bad);
  await sensors.createSensor(bad, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  await made(bad, { kind: 'sensor', sensor: 'Alarm', test: 'on' }, { ignoreUnderS: 0 }, ['start']);
  await db.insert(calcState).values({
    deviceKey: bad,
    name: 'replay',
    state: { from: iso(0), ask: 'f2', heardOnly: true, heard: { from: iso(0) } },
  });
  const chunk = storedMessages.chunk;
  vi.spyOn(storedMessages, 'chunk').mockImplementation(async (...args) => {
    if (args[0] === bad) throw new Error('measurement failed');
    return chunk.apply(storedMessages, args);
  });
  await send(
    [placeless(bad, 100, { 'io.alarm': true }), placeless(good, 100, { 'io.alarm': true })],
    105,
  );
  const starts = (await firings(goodAlert)).filter((f) => f.edge === 'start');
  expect(starts).toHaveLength(1);
  expect(starts[0]?.status).toBe('fired');
  expect(await actionsFor(starts[0]?.id ?? '')).toBe(1);
});

it('charges a refused too-long unit and leaves it alone until its ask changes', async () => {
  const id = 'too-long-charged';
  await unit(id);
  await sensors.createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  await made(id, { kind: 'sensor', sensor: 'Alarm', test: 'on' }, { ignoreUnderS: 0 }, ['start']);
  vi.setSystemTime(at(400));
  await apply({
    gateway: 't',
    sentAt: iso(400),
    positions: Array.from({ length: 300 }, (_, i) => ({
      ...placeless(id, i, { 'io.alarm': true }),
      receivedAt: iso(400),
    })),
  });
  await db.insert(calcState).values({
    deviceKey: id,
    name: 'replay',
    state: { from: iso(0), ask: 'a1', heardOnly: true, heard: { from: iso(0) } },
  });
  const chunk = storedMessages.chunk;
  let calls = 0;
  vi.spyOn(storedMessages, 'chunk').mockImplementation(async (...args) => {
    if (args[0] === id) calls += 1;
    return chunk.apply(storedMessages, args);
  });
  vi.setSystemTime(at(500));
  const first = await replayImmediate(id, at(500));
  expect(first).toEqual({ used: limits.units.replayImmediateMessages + 1, finished: false });
  expect(calls).toBe(1);
  const second = await replayImmediate(id, at(501));
  expect(second).toEqual({ used: 0, finished: false });
  expect(calls).toBe(1);
  const [row] = await db.select().from(calcState).where(eq(calcState.deviceKey, id));
  await db
    .update(calcState)
    .set({ state: { ...(row?.state as Record<string, unknown>), ask: 'a2' } })
    .where(eq(calcState.deviceKey, id));
  const third = await replayImmediate(id, at(502));
  expect(third).toEqual({ used: limits.units.replayImmediateMessages + 1, finished: false });
  expect(calls).toBe(2);
});

it('charges read rows when the shared budget refuses and when a read fails', async () => {
  const budgetId = 'budget-charged';
  await unit(budgetId);
  await sensors.createSensor(budgetId, {
    name: 'Alarm',
    type: 'customDigital',
    formula: 'io.alarm',
  });
  await made(budgetId, { kind: 'sensor', sensor: 'Alarm', test: 'on' }, { ignoreUnderS: 0 }, [
    'start',
  ]);
  vi.setSystemTime(at(100));
  await apply({
    gateway: 't',
    sentAt: iso(100),
    positions: [0, 10, 20].map((second) => ({
      ...placeless(budgetId, second, { 'io.alarm': true }),
      receivedAt: iso(100),
    })),
  });
  await db.insert(calcState).values({
    deviceKey: budgetId,
    name: 'replay',
    state: { from: iso(0), ask: 'budget', heardOnly: true, heard: { from: iso(0) } },
  });
  expect(await replayImmediate(budgetId, at(100), 0)).toEqual({ used: 0, finished: false });
  expect(await replayImmediate(budgetId, at(100), 1)).toEqual({ used: 3, finished: false });
  expect((await pendingReplays([budgetId])).has(budgetId)).toBe(true);

  const failId = 'read-fails-charged';
  await unit(failId);
  await sensors.createSensor(failId, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  await made(failId, { kind: 'sensor', sensor: 'Alarm', test: 'on' }, { ignoreUnderS: 0 }, [
    'start',
  ]);
  vi.setSystemTime(at(100));
  await apply({
    gateway: 't',
    sentAt: iso(100),
    positions: [0, 10, 20].map((second) => ({
      ...placeless(failId, second, { 'io.alarm': true }),
      receivedAt: iso(100),
    })),
  });
  await db.insert(calcState).values({
    deviceKey: failId,
    name: 'replay',
    state: { from: iso(0), ask: 'fail', heard: { from: iso(0) } },
  });
  const chunk = storedFixes.chunk;
  vi.spyOn(storedFixes, 'chunk').mockImplementation(async (...args) => {
    if (args[0] === failId) throw new Error('placed read failed');
    return chunk.apply(storedFixes, args);
  });
  expect(await replayImmediate(failId, at(100))).toEqual({ used: 3, finished: false });
  expect((await pendingReplays([failId])).has(failId)).toBe(true);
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
  expect(await intervalsOf(id, alarm)).toEqual([['alert-' + alarm, 0, 0]]);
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
  expect(await intervalsOf(id, alarm)).toEqual([['alert-' + alarm, 0, 3_000]]);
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
  const budget = limits.units.replayImmediateBatchMessages;
  Object.assign(limits.units, { replayImmediateBatchMessages: 0 });
  try {
    await send([placeless(id, 890, { 'io.temperature': 12 })], 950);
    expect((await pendingReplays([id])).has(id)).toBe(false);
    const starts = (await firings(temp)).filter((f) => f.edge === 'start');
    expect(starts).toHaveLength(1);
    expect(starts[0]?.status).toBe('fired');
    expect(await actionsFor(starts[0]?.id ?? '')).toBe(1);
  } finally {
    Object.assign(limits.units, { replayImmediateBatchMessages: budget });
  }
});

it('does not overwrite a newer ask with the too-long marker', async () => {
  const id = 'too-long-race';
  await unit(id);
  await sensors.createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  await made(id, { kind: 'sensor', sensor: 'Alarm', test: 'on' }, { ignoreUnderS: 0 }, ['start']);
  vi.setSystemTime(at(400));
  await apply({
    gateway: 't',
    sentAt: iso(400),
    positions: Array.from({ length: 300 }, (_, i) => ({
      ...placeless(id, i, { 'io.alarm': true }),
      receivedAt: iso(400),
    })),
  });
  await db.insert(calcState).values({
    deviceKey: id,
    name: 'replay',
    state: { from: iso(0), ask: 'a1', heardOnly: true, heard: { from: iso(0) } },
  });
  const chunk = storedMessages.chunk;
  let wrote = false;
  vi.spyOn(storedMessages, 'chunk').mockImplementation(async (...args) => {
    const rows = await chunk.apply(storedMessages, args);
    if (!wrote && args[0] === id) {
      wrote = true;
      await db
        .update(calcState)
        .set({ state: { from: iso(0), ask: 'a2', heardOnly: true, heard: { from: iso(0) } } })
        .where(eq(calcState.deviceKey, id));
    }
    return rows;
  });
  expect(await replayImmediate(id, at(500))).toEqual({
    used: limits.units.replayImmediateMessages + 1,
    finished: false,
  });
  expect(wrote).toBe(true);
  const [row] = await db.select().from(calcState).where(eq(calcState.deviceKey, id));
  const state = (row?.state ?? {}) as Record<string, unknown>;
  expect(state.ask).toBe('a2');
  expect(state.tooLong).toBeUndefined();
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
  Object.assign(limits.units, { replayImmediateBatchMessages: 0 });
  try {
    const first = await telemetryReads(() =>
      send(
        [placeless(id, 30, { 'io.alarm': true }), placeless(id, 90_300, { 'io.temperature': 5 })],
        90_310,
      ),
    );
    expect(first.rows).toBeLessThanOrEqual(10);
  } finally {
    Object.assign(limits.units, { replayImmediateBatchMessages: 1_000 });
  }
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
  Object.assign(limits.units, { replayImmediateBatchMessages: 0 });
  try {
    const first = await telemetryReads(() =>
      send(
        [placeless(id, 30, { 'io.alarm': true }), placeless(id, 90_300, { 'io.temperature': 12 })],
        90_310,
      ),
    );
    expect(first.rows).toBeLessThanOrEqual(12);
  } finally {
    Object.assign(limits.units, { replayImmediateBatchMessages: 1_000 });
  }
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
  const savedBudget = limits.units.replayImmediateBatchMessages;
  Object.assign(limits.units, { replayImmediateBatchMessages: 0 });
  try {
    await telemetryReads(() =>
      send([fixed(id, 30, { 'io.alarm': true }), fixed(id, 1_010)], 1_015),
    );
  } finally {
    Object.assign(limits.units, { replayImmediateBatchMessages: savedBudget });
  }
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
