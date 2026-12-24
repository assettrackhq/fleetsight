// Sensor alerts over messages without a place, beside the thread that reads fixes: cursors, failures,
// retention, what a recompute reads and until when, memories, tests of a draft and late clips.
import type { AlertAction, AlertBody, IngestPosition } from '@routly/contract';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('../ingest/engineInputs.js', async (original) => {
  const real = await original<typeof import('../ingest/engineInputs.js')>();
  return { ...real, engineInputs: vi.fn(real.engineInputs) };
});

vi.mock('../ingest/seed.js', async (original) => {
  const real = await original<typeof import('../ingest/seed.js')>();
  return { ...real, runSpan: vi.fn(real.runSpan) };
});

const { db } = await import('../../db/client.js');
const {
  alert,
  alertAction,
  alertFiring,
  calcState,
  interval,
  setting,
  telemetry,
  user,
  vehicle,
  zone,
} = await import('../../db/schema.js');
const { ingestBatch, apply } = await import('../ingest/ingest.js');
const { engineInputs } = await import('../ingest/engineInputs.js');
const { runSweeps } = await import('../../jobs/intervals.js');
const { sweep } = await import('../../jobs/retention.js');
const { limits } = await import('../../config/limits.js');
const { readSettings, updateSettings } = await import('../../domain/settings/index.js');
const { saveAlert, testAlert } = await import('./index.js');
const sensors = await import('../sensors/index.js');
const { pendingReplays, requestReplay, runReplays, spans, spanKey, storedFixes, storedMessages } =
  await import('../../adapters/engine/index.js');
const { and, asc, eq } = await import('drizzle-orm');

const engineInputsMock = vi.mocked(engineInputs);
const runSpanMock = vi.mocked((await import('../ingest/seed.js')).runSpan);
const START = Date.UTC(2026, 4, 4, 8, 0, 0);
const S = 1_000;
const at = (second: number) => new Date(START + second * S);
const DAY = 24 * 3600;

/// A fix every `step` seconds from `a` to `b`, at the speed `speedAt` gives.
function fixes(
  ident: string,
  a: number,
  b: number,
  speedAt: (second: number) => number,
  params: (second: number) => Record<string, number | boolean> = () => ({}),
  step = 10,
): IngestPosition[] {
  const out: IngestPosition[] = [];
  for (let s = a; s <= b; s += step)
    out.push({
      ident,
      timestamp: at(s).toISOString(),
      receivedAt: at(s).toISOString(),
      'position.latitude': 59.33 + s / 10_000,
      'position.longitude': 18.06,
      'position.speed': speedAt(s),
      'position.direction': 0,
      'position.altitude': 20,
      params: { 'position.valid': true, 'jt808.status': 1, ...params(s) },
    });
  return out;
}

const placeless = (
  ident: string,
  second: number,
  params: Record<string, number | string | boolean> = {},
): IngestPosition => ({
  ident,
  timestamp: at(second).toISOString(),
  receivedAt: at(second).toISOString(),
  'position.latitude': 0,
  'position.longitude': 0,
  'position.speed': 0,
  'position.direction': 0,
  'position.altitude': 0,
  params: { 'position.valid': true, 'jt808.status': 0, ...params },
});

async function send(positions: IngestPosition[], late = 0) {
  const newest = Math.max(...positions.map((p) => Date.parse(p.timestamp)));
  vi.setSystemTime(newest + 5_000 + late);
  await ingestBatch({ gateway: 't', sentAt: new Date().toISOString(), positions });
}

async function sendLate(positions: IngestPosition[], now: Date) {
  vi.setSystemTime(now);
  await ingestBatch({
    gateway: 't',
    sentAt: now.toISOString(),
    positions: positions.map((p) => ({ ...p, receivedAt: now.toISOString() })),
  });
}

const unit = async (id: string, trip: Record<string, unknown> = {}) =>
  await db.insert(vehicle).values({ id, ident: id, name: id, protocol: 'jt808', trip });

const alarmSensor = async (id: string, name = 'Alarm', formula = 'io.alarm') =>
  await sensors.createSensor(id, { name, type: 'customDigital', formula });

const TASK = { kind: 'task', assignee: null, note: '' } as const;
async function made(body: Partial<AlertBody> & Pick<AlertBody, 'trigger'>, id?: string) {
  const saved = await saveAlert(
    { name: 'Test', level: 'high', actions: [TASK], edges: ['start', 'end'], ...body },
    { id: null, name: 'Tester' },
    id,
  );
  if (!saved || 'error' in saved) throw new Error(JSON.stringify(saved));
  await db
    .update(alert)
    .set({ createdAt: new Date(0), triggerEditedAt: new Date(0) })
    .where(eq(alert.id, saved.id));
  return saved.id;
}

const firingsOf = async (alertId: string) =>
  await db
    .select()
    .from(alertFiring)
    .where(eq(alertFiring.alertId, alertId))
    .orderBy(asc(alertFiring.at), asc(alertFiring.edge));
const seen = async (alertId: string) =>
  (await firingsOf(alertId)).map((f) => [f.edge, (f.at.getTime() - START) / S, f.status]);
const actionsOf = async (firingId: string) =>
  await db.select().from(alertAction).where(eq(alertAction.firingId, firingId));

const units = limits.units as {
  replayChunk: number;
  replayChunksPerSweep: number;
  replayMostFailures: number;
};

/// Sweeps until the unit's recompute is done: a thread given up leaves the other to the next sweep.
async function sweepsUntilDone(id: string, now: Date) {
  for (let i = 0; i < 20 && (await pendingReplays([id])).has(id); i += 1) await runReplays(now);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  engineInputsMock.mockClear();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('restarts a recompute from the earliest cursor behind a late message', async () => {
  await unit('earliest');
  await alarmSensor('earliest');
  await send([
    ...fixes(
      'earliest',
      100,
      100,
      () => 50,
      () => ({ 'io.alarm': false }),
    ),
    placeless('earliest', 5, { 'io.alarm': true }),
  ]);
  const id = await made({
    trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' },
    units: { unitIds: ['earliest'], groupIds: [] },
  });
  const [chunk, turns] = [units.replayChunk, units.replayChunksPerSweep];
  try {
    units.replayChunk = 3;
    units.replayChunksPerSweep = 1;
    await requestReplay('earliest', new Date(0));
    await runReplays(at(60));
    expect((await pendingReplays(['earliest'])).get('earliest')?.next).toBeDefined();
    await sendLate([placeless('earliest', 50, { 'io.alarm': false })], at(110));
    units.replayChunksPerSweep = 100;
    for (let n = 0; n < 200 && (await pendingReplays(['earliest'])).has('earliest'); n += 1)
      await runReplays(at(90));
  } finally {
    units.replayChunk = chunk;
    units.replayChunksPerSweep = turns;
  }
  expect(await seen(id)).toContainEqual(['start', 5, 'fired']);
});

/// A finished placed thread wrote its trips; giving up the heard thread drops only the heard
/// thread's own intervals and states.
it('moves both threads on together, so a late message never sends a recompute back to its start', async () => {
  await unit('together');
  await alarmSensor('together');
  await made({
    trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' },
    units: { unitIds: ['together'], groupIds: [] },
  });
  await send(fixes('together', 0, 1_000, () => 50));
  await requestReplay('together', new Date(0));
  const { replayChunk, replayChunksPerSweep } = units;
  Object.assign(units, { replayChunk: 5, replayChunksPerSweep: 20 });
  try {
    await runReplays(new Date());
    const before = (await pendingReplays(['together'])).get('together');
    await send([placeless('together', 305)]);
    const row = (await pendingReplays(['together'])).get('together');
    expect(row?.heard?.from ?? row?.heard?.next).toBeDefined();
    expect(Date.parse(row?.heard?.from ?? row?.heard?.next ?? '')).toBeGreaterThanOrEqual(
      at(250).getTime(),
    );
    expect(before?.next).toBeDefined();
    expect(row?.next).toBe(before?.next);
  } finally {
    Object.assign(units, { replayChunk, replayChunksPerSweep });
  }
});

it('resumes a given-up heard thread at a later placeless point', async () => {
  await unit('placeless-resume');
  await alarmSensor('placeless-resume');
  const sensor = await made({
    trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' },
    units: { unitIds: ['placeless-resume'], groupIds: [] },
  });
  await send([
    placeless('placeless-resume', 0, { 'io.alarm': true }),
    placeless('placeless-resume', 10, { 'io.alarm': false }),
    placeless('placeless-resume', 20, { 'io.alarm': true }),
  ]);
  const most = units.replayMostFailures;
  const broken = vi.spyOn(storedMessages, 'chunk').mockRejectedValue(new Error('heard broke'));
  try {
    units.replayMostFailures = 1;
    await requestReplay('placeless-resume', new Date(0));
    await runReplays(at(310));
    expect((await pendingReplays(['placeless-resume'])).has('placeless-resume')).toBe(false);
  } finally {
    units.replayMostFailures = most;
    broken.mockRestore();
  }

  await send([placeless('placeless-resume', 30, { 'io.alarm': true })]);
  expect((await pendingReplays(['placeless-resume'])).has('placeless-resume')).toBe(true);
  await sweepsUntilDone('placeless-resume', at(40));
  expect(await seen(sensor)).toEqual([
    ['end', 0, 'fired'],
    ['start', 0, 'fired'],
    ['start', 20, 'fired'],
  ]);
});

it('tells an alarm on arrival while a hole cannot be filled, until a sensor changes', async () => {
  const id = 'lasting-hole';
  await unit(id);
  const sensor = await alarmSensor(id);
  if (!sensor || 'error' in sensor) throw new Error(JSON.stringify(sensor));
  const alertId = await made({
    trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' },
    units: { unitIds: [id], groupIds: [] },
    edges: ['start'],
  });
  await send([0, 60, 120, 180].map((s) => placeless(id, s, { 'io.alarm': s === 60 ? 1 : 0 })));
  const { chunk } = storedMessages;
  const broken = vi.spyOn(storedMessages, 'chunk').mockImplementation(async (...args) => {
    const rows = await chunk(...args);
    if (args[0] === id && rows.some((row) => Date.parse(row.timestamp) === at(120).getTime()))
      throw new Error('unreadable');
    return rows;
  });
  const waits = async () => (await pendingReplays([id])).has(id);
  const starts = async () => (await seen(alertId)).map(([, second]) => second);
  await requestReplay(id, new Date(0));
  await sweepsUntilDone(id, at(200));
  expect(await waits()).toBe(false);

  /// The first message after the hole appeared asks for it, and that try fails.
  await send([placeless(id, 300, { 'io.alarm': 0 })]);
  expect(await waits()).toBe(true);
  await sweepsUntilDone(id, at(310));
  for (const second of [600, 1200]) {
    await send([placeless(id, second, { 'io.alarm': 1 })]);
    expect(await waits()).toBe(false);
    expect(await starts()).toContain(second);
    await send([placeless(id, second + 30, { 'io.alarm': 0 })]);
    await sweepsUntilDone(id, at(second + 40));
  }

  broken.mockRestore();
  await db.delete(alertFiring).where(eq(alertFiring.alertId, alertId));
  await sensors.changeSensor(id, sensor.id, { formula: 'io.alarm * 1' });
  await send([placeless(id, 1800, { 'io.alarm': 0 })]);
  expect(await waits()).toBe(true);
  await sweepsUntilDone(id, at(1810));
  expect(await starts()).toContain(60);
  await send([placeless(id, 2400, { 'io.alarm': 1 })]);
  expect(await waits()).toBe(false);
});

it('keeps a finished placed trip when the heard thread is given up', async () => {
  await unit('gave-up-heard');
  await alarmSensor('gave-up-heard');
  await send([
    ...fixes(
      'gave-up-heard',
      0,
      1200,
      () => 50,
      () => ({ 'io.alarm': false }),
      30,
    ),
    ...fixes(
      'gave-up-heard',
      1230,
      1500,
      () => 0,
      () => ({ 'io.alarm': false }),
      30,
    ),
  ]);
  await made({
    trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' },
    units: { unitIds: ['gave-up-heard'], groupIds: [] },
  });
  const spy = vi.spyOn(storedMessages, 'chunk').mockRejectedValue(new Error('heard broke'));
  const [chunk, most] = [units.replayChunk, units.replayMostFailures];
  try {
    units.replayChunk = 10;
    units.replayMostFailures = 1;
    await requestReplay('gave-up-heard', new Date(0));
    await sweepsUntilDone('gave-up-heard', at(1600));
  } finally {
    units.replayChunk = chunk;
    units.replayMostFailures = most;
    spy.mockRestore();
  }
  expect((await pendingReplays(['gave-up-heard'])).has('gave-up-heard')).toBe(false);
  const trips = (
    await db.select().from(interval).where(eq(interval.vehicleId, 'gave-up-heard'))
  ).filter((row) => row.type === 'trip');
  expect(trips.length).toBeGreaterThan(0);
});

it('keeps a sensor start past retention until its end is told', async () => {
  const kept = (await readSettings()).retentionDays;
  await updateSettings({ retentionDays: 1 });
  try {
    await unit('stuck');
    await alarmSensor('stuck');
    const id = await made({
      trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' },
      units: { unitIds: ['stuck'], groupIds: [] },
    });
    await send([placeless('stuck', 0, { 'io.alarm': true })]);
    expect(await seen(id)).toEqual([['start', 0, 'fired']]);
    const reporting = Array.from({ length: DAY / 600 }, (_, i) =>
      placeless('stuck', (i + 1) * 600, { 'io.alarm': true }),
    );
    await send(reporting);
    /// The open episode's start is already older than retention, and it stays.
    await sweep(at(DAY + 100));
    expect(await seen(id)).toEqual([['start', 0, 'fired']]);
    await send([placeless('stuck', DAY + 120, { 'io.alarm': 0 })]);
    expect(await seen(id)).toEqual([
      ['start', 0, 'fired'],
      ['end', DAY, 'fired'],
    ]);
    await sweep(at(2 * DAY + 220));
    expect(await seen(id)).toEqual([]);
  } finally {
    await updateSettings({ retentionDays: kept });
  }
});

it('keeps messages older than retention out of the heard thread and owed replays', async () => {
  const kept = (await readSettings()).retentionDays;
  await updateSettings({ retentionDays: 2 });
  try {
    await unit('oldclock');
    await alarmSensor('oldclock');
    const id = await made({
      trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' },
      units: { unitIds: ['oldclock'], groupIds: [] },
    });
    await unit('oldmixed');
    await alarmSensor('oldmixed');
    const mixed = await made({
      trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' },
      units: { unitIds: ['oldmixed'], groupIds: [] },
    });
    await unit('oldowed');
    await alarmSensor('oldowed');
    await made({
      trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' },
      units: { unitIds: ['oldowed'], groupIds: [] },
    });
    const now = at(30 * DAY);
    await sendLate([placeless('oldclock', 0, { 'io.alarm': true })], now);
    expect(await firingsOf(id)).toEqual([]);
    expect((await pendingReplays(['oldclock'])).has('oldclock')).toBe(false);

    const latest = new Date(now.getTime() - 10 * S);
    await sendLate(
      [
        placeless('oldmixed', 0, { 'io.alarm': true }),
        { ...placeless('oldmixed', 0, { 'io.alarm': true }), timestamp: latest.toISOString() },
      ],
      now,
    );
    expect(await seen(mixed)).toEqual([['start', (latest.getTime() - START) / S, 'fired']]);

    vi.setSystemTime(now);
    const staged = await apply({
      gateway: 't',
      sentAt: now.toISOString(),
      positions: [
        { ...placeless('oldowed', 0, { 'io.alarm': true }), receivedAt: now.toISOString() },
      ],
    });
    expect(staged.owed.replays).toEqual([]);
  } finally {
    await updateSettings({ retentionDays: kept });
  }

  /// The settings screen refuses 0; a stored one still keeps everything.
  await db
    .insert(setting)
    .values({ key: 'retentionDays', value: 0 })
    .onConflictDoUpdate({ target: [setting.orgId, setting.key], set: { value: 0 } });
  try {
    expect((await readSettings()).retentionDays).toBe(0);
    await unit('oldkept');
    await alarmSensor('oldkept');
    const id = await made({
      trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' },
      units: { unitIds: ['oldkept'], groupIds: [] },
    });
    await sendLate([placeless('oldkept', 0, { 'io.alarm': true })], at(30 * DAY));
    expect((await firingsOf(id)).length).toBeGreaterThan(0);
  } finally {
    await updateSettings({ retentionDays: kept });
  }
});

it('decides a heard unit goes to recompute before engineInputs and keeps placed columns', async () => {
  await unit('lateheard4');
  await alarmSensor('lateheard4');
  await made({
    trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' },
    units: { unitIds: ['lateheard4'], groupIds: [] },
  });
  await send([placeless('lateheard4', 1000, { 'io.alarm': false })]);
  const [chunk, turns] = [units.replayChunk, units.replayChunksPerSweep];
  try {
    units.replayChunk = 1;
    units.replayChunksPerSweep = 1;
    await requestReplay('lateheard4', new Date(0));
    await runReplays(at(1010));
  } finally {
    units.replayChunk = chunk;
    units.replayChunksPerSweep = turns;
  }
  engineInputsMock.mockClear();
  await sendLate(
    [
      placeless('lateheard4', 500, { 'io.alarm': true }),
      placeless('lateheard4', 1005, { 'io.alarm': false }),
    ],
    at(1010),
  );
  const reads = engineInputsMock.mock.calls.filter((call) =>
    call[0].some((entry) => entry.vehicleId === 'lateheard4'),
  );
  expect(reads).toEqual([]);

  await unit('latecols');
  await alarmSensor('latecols');
  await made({
    trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' },
    units: { unitIds: ['latecols'], groupIds: [] },
  });
  await send([placeless('latecols', 1000, { 'io.alarm': false })]);
  engineInputsMock.mockClear();
  await sendLate(
    [
      {
        ...fixes(
          'latecols',
          0,
          0,
          () => 50,
          () => ({}),
        )[0]!,
        params: {
          'position.valid': true,
          'jt808.status': 1,
          'engine.ignition.status': true,
          'vehicle.mileage': 123,
          'gsm.signal.level': 17,
        },
      },
    ],
    at(1010),
  );
  const fed = engineInputsMock.mock.calls.flatMap((call) =>
    call[0].filter((entry) => entry.vehicleId === 'latecols'),
  );
  expect(fed.map((entry) => entry.messages.map((m) => m.timestamp))).toEqual([[at(0)]]);
  for (let n = 0; n < 100 && (await pendingReplays(['latecols'])).has('latecols'); n += 1)
    await runSweeps(at(1020));
  const [row] = await db.select().from(telemetry).where(eq(telemetry.ident, 'latecols'));
  expect(row).toMatchObject({ acc: true, odometerKm: 123, rssi: 17 });
});

it('keeps the live engineInputs read for a late unit with no heard alert', async () => {
  await unit('placedcols');
  await send([placeless('placedcols', 1000, { 'io.alarm': false })]);
  engineInputsMock.mockClear();
  await sendLate([fixes('placedcols', 0, 0, () => 50)[0]!], at(1010));
  expect(
    engineInputsMock.mock.calls.filter((call) =>
      call[0].some((entry) => entry.vehicleId === 'placedcols'),
    ).length,
  ).toBeGreaterThan(0);
});

it('reads a message that arrived while a sweep ran before deleting the recompute row', async () => {
  await unit('movingclock');
  await alarmSensor('movingclock');
  const id = await made({
    trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' },
    units: { unitIds: ['movingclock'], groupIds: [] },
  });
  await send(
    fixes(
      'movingclock',
      0,
      0,
      () => 50,
      () => ({ 'io.alarm': false }),
    ),
  );
  const real = storedFixes.chunk;
  let injected = false;
  vi.spyOn(storedFixes, 'chunk').mockImplementation(async (...args) => {
    const rows = await real(...args);
    if (!injected && args[0] === 'movingclock') {
      injected = true;
      vi.setSystemTime(at(600));
      await apply({
        gateway: 't',
        sentAt: at(600).toISOString(),
        positions: [
          {
            ...placeless('movingclock', 400, { 'io.alarm': true }),
            receivedAt: at(600).toISOString(),
          },
        ],
      });
    }
    return rows;
  });
  vi.setSystemTime(at(0));
  await requestReplay('movingclock', at(0));
  await runReplays(at(0));
  expect((await pendingReplays(['movingclock'])).has('movingclock')).toBe(false);
  expect(await seen(id)).toContainEqual(['start', 400, 'fired']);
});

it('counts failures per thread, old counts belong to placed, and gives up only the failed thread', async () => {
  await unit('oldcount');
  await alarmSensor('oldcount');
  await made({
    trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' },
    units: { unitIds: ['oldcount'], groupIds: [] },
  });
  await send([
    placeless('oldcount', 0, { 'io.alarm': true }),
    placeless('oldcount', 10, { 'io.alarm': false }),
  ]);
  await db.delete(calcState).where(eq(calcState.name, 'replay'));
  await db.insert(calcState).values({
    deviceKey: 'oldcount',
    name: 'replay',
    state: {
      from: new Date(0).toISOString(),
      ask: 'old-ask',
      next: at(0).toISOString(),
      after: false,
      prior: null,
      reached: at(0).toISOString(),
      failures: 1,
      began: at(0).toISOString(),
    },
  });
  const [most] = [units.replayMostFailures];
  const spy = vi.spyOn(storedMessages, 'chunk').mockRejectedValue(new Error('heard broke'));
  try {
    units.replayMostFailures = 2;
    await runReplays(at(100));
  } finally {
    units.replayMostFailures = most;
    spy.mockRestore();
  }
  const old = (await pendingReplays(['oldcount'])).get('oldcount');
  expect(old?.failures).toBe(1);
  expect(old?.heard?.failures).toBe(1);
  await db
    .delete(calcState)
    .where(and(eq(calcState.deviceKey, 'oldcount'), eq(calcState.name, 'replay')));

  await unit('threadcount');
  await alarmSensor('threadcount');
  await send(
    fixes(
      'threadcount',
      0,
      30,
      () => 50,
      () => ({ 'io.alarm': false }),
    ),
  );
  const id = await made({
    trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' },
    units: { unitIds: ['threadcount'], groupIds: [] },
  });
  const [chunk, turns] = [units.replayChunk, units.replayChunksPerSweep];
  const broken = vi.spyOn(storedMessages, 'chunk').mockRejectedValue(new Error('heard broke'));
  try {
    units.replayChunk = 3;
    units.replayChunksPerSweep = 100;
    units.replayMostFailures = 2;
    await requestReplay('threadcount', new Date(0));
    await runReplays(at(60));
    expect((await pendingReplays(['threadcount'])).get('threadcount')?.heard?.failures).toBe(1);
    await send(
      fixes(
        'threadcount',
        40,
        40,
        () => 50,
        () => ({ 'io.alarm': false }),
      ),
    );
    await sweepsUntilDone('threadcount', at(70));
    expect((await pendingReplays(['threadcount'])).has('threadcount')).toBe(false);
  } finally {
    units.replayChunk = chunk;
    units.replayChunksPerSweep = turns;
    units.replayMostFailures = most;
    broken.mockRestore();
  }
  expect(await seen(id)).toEqual([]);

  await unit('heldplaced');
  await alarmSensor('heldplaced');
  await send([
    ...fixes(
      'heldplaced',
      0,
      30,
      () => 50,
      () => ({ 'io.alarm': false }),
    ),
    placeless('heldplaced', 35, { 'io.alarm': true }),
    placeless('heldplaced', 40, { 'io.alarm': false }),
  ]);
  await made({
    trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' },
    units: { unitIds: ['heldplaced'], groupIds: [] },
  });
  const real = storedMessages.chunk;
  let added = false;
  const inject = vi.spyOn(storedMessages, 'chunk').mockImplementation(async (...args) => {
    if (!added && args[0] === 'heldplaced') {
      added = true;
      await apply({
        gateway: 't',
        sentAt: new Date().toISOString(),
        positions: [
          {
            ...fixes('heldplaced', 50, 50, () => 50)[0]!,
            timestamp: at(50).toISOString(),
            receivedAt: at(50).toISOString(),
          },
        ],
      });
      throw new Error('heard broke');
    }
    return real(...args);
  });
  try {
    units.replayChunk = 100;
    units.replayChunksPerSweep = 100;
    units.replayMostFailures = 1;
    await requestReplay('heldplaced', new Date(0));
    await runReplays(at(60));
    expect((await pendingReplays(['heldplaced'])).has('heldplaced')).toBe(true);
  } finally {
    units.replayChunk = chunk;
    units.replayChunksPerSweep = turns;
    units.replayMostFailures = most;
    inject.mockRestore();
  }
  await db
    .delete(calcState)
    .where(and(eq(calcState.deviceKey, 'heldplaced'), eq(calcState.name, 'replay')));
});

it('keeps the heard thread out of zones and zone memory', async () => {
  await db.insert(zone).values({
    id: 'placeless-between',
    name: 'Between',
    kind: 'circle',
    centerLat: 59.38315,
    centerLon: 18.06,
    radiusM: 200,
    colour: '#336699',
  });
  for (const id of ['zoneonly', 'zoneheard']) {
    await unit(id);
    if (id === 'zoneheard') await alarmSensor(id);
  }
  const alertId = await made({
    trigger: { kind: 'zone', zoneIds: ['placeless-between'], groupIds: [], inside: true },
    units: { unitIds: ['zoneonly', 'zoneheard'], groupIds: [] },
    timing: { forAtLeastS: 0, ignoreUnderS: 0 },
  });
  await made({
    trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' },
    units: { unitIds: ['zoneheard'], groupIds: [] },
  });
  const spot = (ident: string, second: number, lat: number): IngestPosition => ({
    ...fixes(ident, second, second, () => 50)[0]!,
    'position.latitude': lat,
    'position.longitude': 18.06,
  });
  const points = [
    [0, 59.33],
    [10, 59.38],
    [20, 59.3863],
  ] as const;
  for (const [second, lat] of points) {
    await send([
      spot('zoneonly', second, lat),
      {
        ...spot('zoneheard', second, lat),
        params: { 'position.valid': true, 'jt808.status': 1, 'io.alarm': false },
      },
    ]);
  }
  /// The second fix is a jump the third confirms, so the placed thread drives through the zone once.
  const crossed = async () =>
    (await db.select().from(alertFiring).where(eq(alertFiring.alertId, alertId)))
      .map((one) => [one.vehicleId, one.edge, one.at.toISOString()])
      .sort();
  const once = ['zoneheard', 'zoneonly'].map((id) => [id, 'start', at(20).toISOString()]);
  expect(await crossed()).toEqual(once);
  for (let n = 0; n < 20 && (await pendingReplays(['zoneheard'])).has('zoneheard'); n += 1)
    await runReplays(at(30));
  expect(await crossed()).toEqual(once);
});

it('tests a disabled alert as if enabled, on placeless messages too', async () => {
  await unit('disabled-test');
  await alarmSensor('disabled-test');
  await send([
    placeless('disabled-test', 0, { 'io.alarm': true }),
    placeless('disabled-test', 10, { 'io.alarm': false }),
  ]);
  const body = {
    name: 'Disabled',
    level: 'high' as const,
    enabled: false,
    trigger: { kind: 'sensor' as const, sensor: 'Alarm', test: 'on' as const },
    edges: ['start', 'end'] as ('start' | 'end')[],
    actions: [TASK],
  };
  const test = await testAlert(body, 'disabled-test', 1, at(3600));
  if (!test || 'error' in test) throw new Error(JSON.stringify(test));
  expect(test.firings.map((f) => [f.edge, f.status])).toEqual([
    ['start', 'fired'],
    ['end', 'fired'],
  ]);
  const saved = await saveAlert(body, { id: null, name: 'Tester' });
  if (!saved || 'error' in saved) throw new Error(JSON.stringify(saved));
  await db
    .update(alert)
    .set({ createdAt: new Date(0), triggerEditedAt: new Date(0) })
    .where(eq(alert.id, saved.id));
  const again = await testAlert(saved.id, 'disabled-test', 1, at(3600));
  if (!again || 'error' in again) throw new Error(JSON.stringify(again));
  expect(again.firings.map((f) => [f.edge, f.status])).toEqual([
    ['start', 'fired'],
    ['end', 'fired'],
  ]);
});

it('carries a changed sensor alert from chunk to chunk on its own heard span memory', async () => {
  await unit('changedspan');
  await sensors.createSensor('changedspan', { name: 'Level', type: 'custom', formula: 'io.level' });
  const id = await made({
    trigger: { kind: 'sensor', sensor: 'Level', test: 'changed', by: 0.5 },
    units: { unitIds: ['changedspan'], groupIds: [] },
  });
  await send(
    fixes(
      'changedspan',
      0,
      190,
      () => 50,
      (s) => ({ 'io.level': (s / 10) % 2 === 0 ? 2 : 0 }),
      10,
    ),
  );
  const live = await seen(id);
  const [chunk, turns] = [units.replayChunk, units.replayChunksPerSweep];
  try {
    units.replayChunk = 4;
    units.replayChunksPerSweep = 100;
    await requestReplay('changedspan', new Date(0));
    runSpanMock.mockClear();
    await runReplays(at(200));
    /// Read from the past once a thread; every later chunk carries on from the one before.
    expect(runSpanMock).toHaveBeenCalledTimes(2);
  } finally {
    units.replayChunk = chunk;
    units.replayChunksPerSweep = turns;
  }
  expect((await pendingReplays(['changedspan'])).has('changedspan')).toBe(false);
  expect(await seen(id)).toEqual(live);
  expect([...spans.keys()].filter((k) => k.startsWith('changedspan'))).toEqual([
    spanKey('changedspan', 'live'),
  ]);
});

it('pulls one late clip and nothing else for a placeless alarm from three hours ago', async () => {
  await db.insert(user).values({
    id: 'placeless-watcher',
    email: 'placeless-watcher@fleet.test',
    passwordHash: '',
  });
  const video: AlertAction = {
    kind: 'video',
    channels: [1],
    beforeS: 10,
    afterS: 20,
    quality: 'sd',
    mode: 'now',
  };
  const actions: AlertAction[] = [
    TASK,
    {
      kind: 'push',
      to: { userIds: ['placeless-watcher'], roles: [], groupPeople: false },
    },
    video,
  ];
  const now = at(3 * 3_600 + 200);
  for (const [id, liveFirst] of [
    ['latealarmfirst', false],
    ['latealarmback', true],
  ] as const) {
    await unit(id);
    await alarmSensor(id);
    const alertId = await made({
      name: id,
      trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' },
      units: { unitIds: [id], groupIds: [] },
      edges: ['start'],
      actions,
    });
    if (liveFirst) {
      await sendLate(
        [
          placeless(id, 3 * 3_600, { 'io.alarm': false }),
          placeless(id, 3 * 3_600 + 10, { 'io.alarm': false }),
        ],
        now,
      );
    }
    await sendLate([placeless(id, 0, { 'io.alarm': true })], now);
    for (let n = 0; n < 50 && (await pendingReplays([id])).has(id); n += 1)
      await runReplays(new Date(now.getTime() + 60_000));
    const rows = await firingsOf(alertId);
    expect(rows.map((f) => [f.edge, f.status])).toEqual([['start', 'late']]);
    const actionsOfFiring = await actionsOf(rows[0]?.id ?? '');
    expect(actionsOfFiring.map((a) => [a.kind, a.status])).toEqual([['video', 'waiting']]);
  }
});
