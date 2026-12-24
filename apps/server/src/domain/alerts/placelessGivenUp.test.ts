// What a recompute keeps and where it goes on when a thread is given up or has nothing left to read.
import type { IngestPosition } from '@routly/contract';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('../../adapters/engine/feed.js', async (original) => {
  const real = await original<typeof import('../../adapters/engine/feed.js')>();
  return { ...real, lastFixBefore: vi.fn(real.lastFixBefore) };
});
const failedHeardStarts = vi.hoisted(() => new Set<string>());
vi.mock('../../adapters/engine/heardStart.js', async (original) => {
  const real = await original<typeof import('../../adapters/engine/heardStart.js')>();
  return {
    ...real,
    planHeard: vi.fn(async (...args: Parameters<typeof real.planHeard>) => {
      if (failedHeardStarts.has(args[0].id)) throw new Error('heard start failed');
      return real.planHeard(...args);
    }),
  };
});

const { db } = await import('../../db/client.js');
const { alert, alertAction, alertFiring, calcState, deviceLog, interval, telemetry, vehicle } =
  await import('../../db/schema.js');
const { apply, ingestBatch } = await import('../ingest/ingest.js');
const { limits } = await import('../../config/limits.js');
const { saveAlert } = await import('./index.js');
const sensors = await import('../sensors/index.js');
const { pendingReplays, planHeard, requestReplay, runReplays, storedFixes, storedMessages } =
  await import('../../adapters/engine/index.js');
const { failedTurn } = await import('../../adapters/engine/replayStore.js');
const { runSweeps } = await import('../../jobs/intervals.js');
const { lastFixBefore } = await import('../../adapters/engine/feed.js');
const { asc, eq } = await import('drizzle-orm');
const lastFixMock = vi.mocked(lastFixBefore);
const planHeardMock = vi.mocked(planHeard);
const realLastFix = lastFixMock.getMockImplementation() as typeof lastFixBefore;

const START = Date.UTC(2026, 4, 4, 8, 0, 0);
const at = (second: number) => new Date(START + second * 1_000);
const iso = (second: number) => at(second).toISOString();

const message = (ident: string, second: number, placed: boolean, alarm = false) =>
  ({
    ident,
    timestamp: iso(second),
    receivedAt: iso(second),
    'position.latitude': placed ? 59.33 + second / 10_000 : 0,
    'position.longitude': placed ? 18.06 : 0,
    'position.speed': placed ? 50 : 0,
    'position.direction': 0,
    'position.altitude': 0,
    params: { 'position.valid': true, 'jt808.status': placed ? 1 : 0, 'io.alarm': alarm },
  }) satisfies IngestPosition;

async function send(positions: IngestPosition[], now: number) {
  vi.setSystemTime(at(now));
  await ingestBatch({ gateway: 't', sentAt: iso(now), positions });
}

/// A unit with an alarm sensor and an alert on it, as if both were there from the start.
async function watched(id: string) {
  await db.insert(vehicle).values({ id, ident: id, name: id, protocol: 'jt808' });
  await sensors.createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  const saved = await saveAlert(
    {
      name: 'Test',
      level: 'high',
      actions: [{ kind: 'task', assignee: null, note: '' }],
      edges: ['start', 'end'],
      trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' },
      units: { unitIds: [id], groupIds: [] },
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

const row = async (id: string) => (await pendingReplays([id])).get(id);
const put = async (id: string, state: Record<string, unknown>) => {
  await db.delete(calcState).where(eq(calcState.deviceKey, id));
  await db.insert(calcState).values({ deviceKey: id, name: 'replay', state });
};

const units = limits.units as { replayChunk: number; replayChunksPerSweep: number };
const kept = { ...units };
beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));
afterEach(() => {
  Object.assign(units, kept);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('goes on from the new message, not the failed chunk, after a thread is given up', async () => {
  await watched('stuck');
  await put('stuck', {
    from: iso(0),
    ask: 'one',
    next: iso(100),
    after: true,
    began: iso(0),
    heard: { next: iso(20), after: true, givenUp: true },
  });
  await requestReplay('stuck', at(200));
  expect(await row('stuck')).toMatchObject({
    ask: 'one',
    next: iso(100),
    heard: { next: iso(200), after: false, givenUp: false },
  });

  await put('stuck', {
    from: iso(0),
    ask: 'two',
    next: iso(20),
    after: true,
    began: iso(0),
    givenUp: true,
    heard: { next: iso(100), after: true },
  });
  await requestReplay('stuck', at(200));
  expect(await row('stuck')).toMatchObject({
    ask: 'two',
    next: iso(200),
    after: false,
    givenUp: false,
    heard: { next: iso(100) },
  });
  /// A late message restarts both, but not from the chunk that was given up.
  await put('stuck', {
    from: iso(0),
    ask: 'three',
    next: iso(100),
    after: true,
    began: iso(0),
    heard: { next: iso(20), after: true, givenUp: true },
  });
  await requestReplay('stuck', at(60));
  expect((await row('stuck'))?.from).toBe(iso(60));
});

it('restarts a unit without places near a late message, not at the start', async () => {
  await watched('noplace');
  await send(
    Array.from({ length: 12 }, (_, i) => message('noplace', i * 10, false)),
    115,
  );
  Object.assign(units, { replayChunk: 3, replayChunksPerSweep: 1 });
  await requestReplay('noplace', new Date(0));
  await runReplays(at(115));
  await runReplays(at(115));
  const heardAt = (await row('noplace'))?.heard?.next;
  expect(heardAt).toBe(iso(50));
  await requestReplay('noplace', at(45));
  expect((await row('noplace'))?.from).toBe(iso(45));
});

it('keeps the trips of a restarted recompute that is given up before its first chunk', async () => {
  await watched('restarted');
  await db.insert(interval).values({
    vehicleId: 'restarted',
    type: 'trip',
    begin: at(10),
    end: at(50),
    id: 'restarted-trip',
    partitionKey: '2026-05',
    metrics: {},
  });
  await put('restarted', {
    from: iso(60),
    ask: 'again',
    began: iso(0),
    failures: limits.units.replayMostFailures - 1,
  });
  await failedTurn('restarted', 'again', new Error('alerts broke'), at(100));
  expect(await row('restarted')).toBeUndefined();
  const left = await db.select().from(interval).where(eq(interval.vehicleId, 'restarted'));
  expect(left.map((one) => one.type)).toEqual(['trip']);
});

it.each(['placed', 'heard'] as const)(
  'does not begin a proved %s thread again after its durable start is given up',
  async (failed) => {
    const id = `proved-${failed}`;
    await watched(id);
    await send(
      Array.from({ length: 6 }, (_, second) => message(id, second * 10, true, second < 4)),
      55,
    );
    await put(id, {
      from: iso(0),
      ask: 'proved',
      failures: failed === 'placed' ? limits.units.replayMostFailures - 1 : 0,
      holeStart: failed === 'placed' ? iso(0) : undefined,
      next: failed === 'heard' ? iso(0) : undefined,
      after: false,
      heard: {
        from: failed === 'heard' ? iso(0) : undefined,
        next: failed === 'placed' ? iso(0) : undefined,
        after: false,
        failures: failed === 'heard' ? limits.units.replayMostFailures - 1 : 0,
        holeStart: failed === 'heard' ? iso(0) : undefined,
      },
    });
    await failedTurn(id, 'proved', new Error('durable begin failed'), at(60), failed);
    expect(await row(id)).toMatchObject(
      failed === 'placed'
        ? { givenUp: true, heard: { next: iso(0) } }
        : { next: iso(0), heard: { givenUp: true } },
    );
    if (failed === 'placed') expect((await row(id))?.holeStart).toBeUndefined();
    else expect((await row(id))?.heard?.holeStart).toBeUndefined();

    /// A surviving marker, as in a row written before this fix, must not restart the stopped thread.
    const stopped = await row(id);
    expect(stopped).toBeDefined();
    await put(id, {
      ...stopped,
      ...(failed === 'placed'
        ? { holeStart: iso(0) }
        : { heard: { ...stopped?.heard, holeStart: iso(0) } }),
    });
    lastFixMock.mockClear();
    planHeardMock.mockClear();
    failedHeardStarts.add(id);
    await runReplays(at(60));
    failedHeardStarts.delete(id);
    expect(lastFixMock.mock.calls.filter(([ident]) => ident === id)).toEqual([]);
    expect(planHeardMock.mock.calls.filter(([unit]) => unit.id === id)).toEqual([]);
  },
);

it('hears on when the placed thread of a widened recompute fails before its first chunk', async () => {
  await watched('widened');
  /// Rows another test left in this file's shared database would take the one-chunk sweep.
  await db.delete(calcState).where(eq(calcState.name, 'replay'));
  await send(
    Array.from({ length: 12 }, (_, i) => message('widened', i * 10, i === 11, i > 1 && i < 9)),
    115,
  );
  Object.assign(units, { replayChunk: 3, replayChunksPerSweep: 1 });
  await requestReplay('widened', new Date(0), undefined, true);
  await runReplays(at(115));
  await send([message('widened', 45, true, true)], 116);
  expect(await row('widened')).toMatchObject({
    from: iso(45),
    heard: { from: expect.any(String) },
  });
  for (let n = 0; n < limits.units.replayMostFailures; n += 1)
    await failedTurn(
      'widened',
      (await row('widened'))?.ask,
      new Error('trips broke'),
      at(116),
      'placed',
    );
  expect(await row('widened')).toMatchObject({ givenUp: true });

  /// The placed thread stays given up: its fixes are not read again.
  const placed = vi.spyOn(storedFixes, 'chunk').mockRejectedValue(new Error('trips broke'));
  Object.assign(units, kept);
  await runReplays(at(117));
  expect(placed.mock.calls.filter(([ident]) => ident === 'widened')).toEqual([]);
  expect(await row('widened')).toBeUndefined();
  const failures = await db.select().from(deviceLog).where(eq(deviceLog.vehicleId, 'widened'));
  expect(failures.filter((one) => one.event === 'recompute.failed')).toHaveLength(1);
  const spans = (await db.select().from(interval).where(eq(interval.vehicleId, 'widened'))).filter(
    (one) => one.type.startsWith('alert-'),
  );
  expect(spans.map((one) => [one.begin, one.end])).toEqual([[at(20), at(80)]]);
});

it('keeps the heard state of a row whose placed thread never got a cursor', async () => {
  const slug = `interval:alert-${await watched('mixed')}`;
  await send([message('mixed', 0, false), message('mixed', 60, false)], 65);
  await put('mixed', { from: iso(0), ask: 'mix', heard: { next: iso(30), after: true } });
  await db.insert(calcState).values({
    deviceKey: 'mixed',
    name: slug,
    state: { all: { openedAt: iso(10), lastActiveAt: iso(30) } },
  });
  for (let n = 0; n < limits.units.replayMostFailures; n += 1)
    await failedTurn('mixed', 'mix', new Error('trips broke'), at(70), 'placed');
  expect(await row('mixed')).toMatchObject({ givenUp: true, heard: { next: iso(30) } });
  const left = await db.select().from(calcState).where(eq(calcState.deviceKey, 'mixed'));
  expect(left.map((one) => one.name)).toContain(slug);
});

it('hears stored messages that have no received time', async () => {
  await watched('older');
  await send([message('older', 0, true)], 5);
  await db.update(telemetry).set({ receivedAt: null }).where(eq(telemetry.ident, 'older'));
  expect(await storedMessages.chunk('older', at(0), false, 10)).toHaveLength(1);
});

it('keeps the newest reading of a unit whose clock runs ahead', async () => {
  await db
    .insert(vehicle)
    .values({ id: 'ahead', ident: 'ahead', name: 'ahead', protocol: 'jt808' });
  const reading = (second: number, came: number, km: number) => ({
    ...message('ahead', second, false),
    receivedAt: iso(came),
    params: { 'position.valid': true, 'jt808.status': 0, 'jt808.0x01': km },
  });
  /// The stored message came ten minutes before its own stamp; an older one follows it late.
  const odometer = async () =>
    (await db.select().from(vehicle).where(eq(vehicle.id, 'ahead')))[0]?.mileageKm;
  await send([reading(10, 10, 5000)], 10);
  const first = await odometer();
  expect(first).toBeGreaterThan(0);
  await db
    .update(telemetry)
    .set({ receivedAt: at(-600) })
    .where(eq(telemetry.ident, 'ahead'));
  await send([reading(5, 20, 1000)], 20);
  expect(await odometer()).toBe(first);
});

async function firingsOf(alertId: string) {
  return await db
    .select()
    .from(alertFiring)
    .where(eq(alertFiring.alertId, alertId))
    .orderBy(asc(alertFiring.at), asc(alertFiring.edge));
}

async function actionsOf(firingId: string) {
  return await db.select().from(alertAction).where(eq(alertAction.firingId, firingId));
}

it('keeps the heard thread when the placed one fails before its first cursor', async () => {
  const id = 'lost-heard';
  const alertId = await watched(id);
  await db.insert(interval).values({
    vehicleId: id,
    type: 'trip',
    begin: at(10),
    end: at(50),
    id: 'lost-heard-trip',
    partitionKey: 'p',
    metrics: {},
  });
  /// The alarm is stored without having been fed live, so only the recompute can fire it.
  await apply({
    gateway: 't',
    sentAt: iso(5),
    positions: [{ ...message(id, 0, false, true), receivedAt: iso(5) }],
  });
  await requestReplay(id, at(0));
  const waiting = await row(id);
  expect(waiting?.heard).toBeUndefined();
  expect(waiting?.next).toBeUndefined();
  lastFixMock.mockRejectedValue(new Error('fix before failed'));
  try {
    for (let n = 0; n < limits.units.replayMostFailures; n += 1) await runSweeps(at(100));
  } finally {
    lastFixMock.mockImplementation(realLastFix);
  }
  expect((await row(id))?.givenUp).toBe(true);
  for (let n = 0; n < 100 && (await row(id)); n += 1) await runSweeps(at(200));
  expect(await row(id)).toBeUndefined();
  const starts = (await firingsOf(alertId)).filter((one) => one.edge === 'start');
  expect(starts).toHaveLength(1);
  expect(starts[0]?.status).toBe('fired');
  expect(await actionsOf(starts[0]?.id ?? '')).toHaveLength(1);
  const left = await db.select().from(interval).where(eq(interval.vehicleId, id));
  expect(left.map((one) => one.type)).toContain('trip');
});

it('lets the row go when the placed thread fails before its first cursor with no heard work', async () => {
  const id = 'no-heard-work';
  await watched(id);
  await db.insert(interval).values({
    vehicleId: id,
    type: 'trip',
    begin: at(10),
    end: at(50),
    id: 'no-heard-work-trip',
    partitionKey: 'p',
    metrics: {},
  });
  await requestReplay(id, at(0));
  expect((await row(id))?.heard).toBeUndefined();
  lastFixMock.mockRejectedValue(new Error('fix before failed'));
  try {
    for (let n = 0; n < limits.units.replayMostFailures; n += 1) await runSweeps(at(100));
  } finally {
    lastFixMock.mockImplementation(realLastFix);
  }
  expect(await row(id)).toBeUndefined();
  const left = await db.select().from(interval).where(eq(interval.vehicleId, id));
  expect(left.map((one) => one.type)).toEqual(['trip']);

  const quiet = 'no-heard-alert';
  await db.insert(vehicle).values({ id: quiet, ident: quiet, name: quiet, protocol: 'jt808' });
  await db.insert(interval).values({
    vehicleId: quiet,
    type: 'trip',
    begin: at(10),
    end: at(50),
    id: 'no-heard-alert-trip',
    partitionKey: 'p',
    metrics: {},
  });
  await put(quiet, { from: iso(0), ask: 'quiet', failures: limits.units.replayMostFailures - 1 });
  await failedTurn(quiet, 'quiet', new Error('fix before failed'), at(70), 'placed');
  expect(await row(quiet)).toBeUndefined();
  const quietLeft = await db.select().from(interval).where(eq(interval.vehicleId, quiet));
  expect(quietLeft.map((one) => one.type)).toEqual(['trip']);
});

it('keeps the placed work when the heard thread is given up before its first cursor', async () => {
  const id = 'heard-gives-up';
  await watched(id);
  await apply({
    gateway: 't',
    sentAt: iso(5),
    positions: [{ ...message(id, 10, true, false), receivedAt: iso(5) }],
  });
  await put(id, { from: iso(0), ask: 'heard', heard: { from: iso(0) } });
  for (let n = 0; n < limits.units.replayMostFailures; n += 1)
    await failedTurn(id, 'heard', new Error('heard broke'), at(20), 'heard');
  expect(await row(id)).toMatchObject({ heard: { givenUp: true } });
  await runReplays(at(30));
  expect(await row(id)).toBeUndefined();
});

async function speedWatched(id: string) {
  await db.insert(vehicle).values({
    id,
    ident: id,
    name: id,
    protocol: 'jt808',
    trip: {
      movingKmh: 3,
      stillSeconds: 20,
      minMovingSeconds: 5,
      shortestSeconds: 0,
      leastKm: 0,
      gapMinutes: 15,
      idleShortestSeconds: 30,
    },
  });
  await sensors.createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  const speed = await saveAlert(
    {
      name: 'Speed',
      level: 'high',
      actions: [{ kind: 'task', assignee: null, note: '' }],
      edges: ['start', 'end'],
      trigger: { kind: 'speed', test: 'above', above: 90 },
      units: { unitIds: [id], groupIds: [] },
    },
    { id: null, name: 'Tester' },
  );
  const alarm = await saveAlert(
    {
      name: 'Alarm',
      level: 'high',
      actions: [{ kind: 'task', assignee: null, note: '' }],
      edges: ['start', 'end'],
      trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' },
      units: { unitIds: [id], groupIds: [] },
    },
    { id: null, name: 'Tester' },
  );
  if (!speed || 'error' in speed || !alarm || 'error' in alarm)
    throw new Error(JSON.stringify({ speed, alarm }));
  await db
    .update(alert)
    .set({ createdAt: new Date(0), triggerEditedAt: new Date(0) })
    .where(eq(alert.id, speed.id));
  await db
    .update(alert)
    .set({ createdAt: new Date(0), triggerEditedAt: new Date(0) })
    .where(eq(alert.id, alarm.id));
  return speed.id;
}

it('keeps one trip and speed alert when a late position resumes a given-up placed thread', async () => {
  const id = 'given-up-late-placed';
  const speedAlert = await speedWatched(id);
  const drive = (second: number) => ({
    ...message(id, second, true),
    'position.speed': second >= 100 ? 100 : 50,
  });
  await send(
    Array.from({ length: 14 }, (_, i) => i * 10)
      .filter((second) => second !== 90)
      .map((second) => drive(second)),
    135,
  );
  vi.setSystemTime(at(2_000));
  await runSweeps(at(2_000));
  await requestReplay(id, at(0));
  lastFixMock.mockRejectedValue(new Error('fix before failed'));
  try {
    for (let n = 0; n < limits.units.replayMostFailures; n += 1) await runSweeps(at(2_100));
  } finally {
    lastFixMock.mockImplementation(realLastFix);
  }
  expect(await row(id)).toMatchObject({ givenUp: true });
  expect((await row(id))?.next).toBeUndefined();
  await send([{ ...drive(90), 'position.speed': 100 }], 2_150);
  for (let n = 0; n < 100 && (await row(id)); n += 1) await runSweeps(at(3_000));
  await runSweeps(at(3_000));
  const rows = (
    await db
      .select()
      .from(interval)
      .where(eq(interval.vehicleId, id))
      .orderBy(asc(interval.begin), asc(interval.end))
  ).map((one) => [
    one.type,
    (one.begin.getTime() - START) / 1_000,
    (one.end.getTime() - START) / 1_000,
  ]);
  expect(rows.filter(([type]) => type === 'trip')).toEqual([['trip', 0, 130]]);
  expect(rows.filter(([type]) => type === `alert-${speedAlert}`)).toEqual([
    [`alert-${speedAlert}`, 90, 130],
  ]);
});

it('keeps one alarm episode when a late alarm resumes a given-up heard thread', async () => {
  const id = 'given-up-late-heard';
  const alertId = await watched(id);
  await send([message(id, 100, false, true), message(id, 120, false, true)], 125);
  vi.setSystemTime(at(2_000));
  await runSweeps(at(2_000));
  const locked = (
    await db
      .select()
      .from(interval)
      .where(eq(interval.vehicleId, id))
      .orderBy(asc(interval.begin), asc(interval.end))
  ).map((one) => [
    one.type,
    (one.begin.getTime() - START) / 1_000,
    (one.end.getTime() - START) / 1_000,
  ]);
  expect(locked).toEqual([[`alert-${alertId}`, 100, 120]]);
  const placedTimes = [0, 10, 20, 30, 40, 50, 60, 70, 80];
  await apply({
    gateway: 't',
    sentAt: iso(2_000),
    positions: placedTimes.map((second) => ({
      ...message(id, second, true, false),
      receivedAt: iso(2_000),
    })),
  });
  await requestReplay(id, at(0));
  failedHeardStarts.add(id);
  try {
    for (let n = 0; n < limits.units.replayMostFailures; n += 1) await runSweeps(at(2_100));
  } finally {
    failedHeardStarts.delete(id);
  }
  expect(await row(id)).toMatchObject({ heard: { givenUp: true } });
  expect((await row(id))?.heard?.next).toBeUndefined();
  Object.assign(units, { replayChunk: 3, replayChunksPerSweep: 1 });
  await runSweeps(at(2_200));
  expect((await row(id))?.next).toBeDefined();
  await send([message(id, 90, false, true)], 2_250);
  Object.assign(units, kept);
  for (let n = 0; n < 100 && (await row(id)); n += 1) await runSweeps(at(3_000));
  await runSweeps(at(3_000));
  const rows = (
    await db
      .select()
      .from(interval)
      .where(eq(interval.vehicleId, id))
      .orderBy(asc(interval.begin), asc(interval.end))
  )
    .filter((one) => one.type === `alert-${alertId}`)
    .map((one) => [
      one.type,
      (one.begin.getTime() - START) / 1_000,
      (one.end.getTime() - START) / 1_000,
    ]);
  expect(rows).toEqual([[`alert-${alertId}`, 90, 120]]);
});

it.each(['placed', 'heard'] as const)(
  'reads what the %s thread gave up when a new message brings it back beside the other',
  async (thread) => {
    const id = `back-to-hole-${thread}`;
    const speedAlert = await speedWatched(id);
    const drive = (second: number) => ({
      ...message(id, second, true, true),
      'position.speed': 100,
    });
    await send(
      Array.from({ length: 14 }, (_, i) => drive(i * 10)),
      135,
    );
    Object.assign(units, { replayChunk: 3, replayChunksPerSweep: 1 });
    await requestReplay(id, at(0));
    await runReplays(at(140));
    await runReplays(at(140));
    const broken = vi
      .spyOn(thread === 'placed' ? storedFixes : storedMessages, 'chunk')
      .mockRejectedValue(new Error(`${thread} broke`));
    for (let n = 0; n < 2 * limits.units.replayMostFailures + 2; n += 1) {
      const now = await row(id);
      if (thread === 'placed' ? now?.givenUp : now?.heard?.givenUp) break;
      await runReplays(at(140));
    }
    broken.mockRestore();
    const left = await row(id);
    expect(thread === 'placed' ? left?.givenUp : left?.heard?.givenUp).toBe(true);
    expect(thread === 'placed' ? left?.next : left?.heard?.next).toBeDefined();

    await send([drive(140)], 145);
    Object.assign(units, kept);
    for (let n = 0; n < 100 && (await row(id)); n += 1) await runSweeps(at(3_000));
    await runSweeps(at(3_000));
    const rows = await db.select().from(interval).where(eq(interval.vehicleId, id));
    const spans = rows
      .filter((one) => one.type === 'trip' || one.type.startsWith('alert-'))
      .map((one) => [
        one.type === 'trip' ? 'trip' : one.type === `alert-${speedAlert}` ? 'speed' : 'alarm',
        (one.begin.getTime() - START) / 1_000,
        (one.end.getTime() - START) / 1_000,
      ])
      .sort();
    expect(spans).toEqual([
      ['alarm', 0, 140],
      ['speed', 0, 140],
      ['trip', 0, 140],
    ]);
  },
);

/// What the unit has stored of one type, as seconds.
const spansOf = async (id: string, type: string) =>
  (await db.select().from(interval).where(eq(interval.vehicleId, id)))
    .filter((one) => one.type === type)
    .map((one) => [(one.begin.getTime() - START) / 1_000, (one.end.getTime() - START) / 1_000])
    .sort(([a = 0], [b = 0]) => a - b);

const settle = async (id: string, now: number) => {
  for (let n = 0; n < 100 && (await row(id)); n += 1) await runSweeps(at(now));
  await runSweeps(at(now));
  expect(await row(id)).toBeUndefined();
};

it('stores an episode that was open where the heard thread was given up', async () => {
  const id = 'open-at-give-up';
  const alertId = await watched(id);
  /// A message that says nothing of the alarm leaves its episode open.
  const silent = (second: number) => ({
    ...message(id, second, false),
    params: { 'position.valid': true, 'jt808.status': 0 },
  });
  await db
    .update(vehicle)
    .set({ trip: { gapMinutes: 5 } })
    .where(eq(vehicle.id, id));
  await apply({
    gateway: 't',
    sentAt: iso(720),
    positions: [
      silent(50),
      message(id, 100, false, true),
      silent(300),
      silent(500),
      message(id, 700, false, true),
      message(id, 710, false, true),
    ].map((one) => ({ ...one, receivedAt: iso(720) })),
  });
  Object.assign(units, { replayChunk: 2, replayChunksPerSweep: 1 });
  await requestReplay(id, at(0));
  for (let n = 0; n < 10 && (await row(id))?.heard?.next !== iso(500); n += 1)
    await runReplays(at(730));
  expect((await row(id))?.heard?.next).toBe(iso(500));
  const broken = vi.spyOn(storedMessages, 'chunk').mockRejectedValue(new Error('heard broke'));
  for (let n = 0; n < 20 && (await row(id)); n += 1) await runReplays(at(730));
  broken.mockRestore();
  expect(await row(id)).toBeUndefined();

  Object.assign(units, kept);
  await requestReplay(id, at(710));
  await settle(id, 5_000);
  const live = await spansOf(id, `alert-${alertId}`);
  expect(live).toEqual([
    [100, 100],
    [700, 710],
  ]);
  await requestReplay(id, at(0));
  await settle(id, 5_000);
  expect(await spansOf(id, `alert-${alertId}`)).toEqual(live);
});

it('gives a unit up when the next message of both threads cannot be read', async () => {
  const id = 'both-unread';
  await watched(id);
  await send(
    Array.from({ length: 6 }, (_, i) => message(id, i * 10, true, false)),
    55,
  );
  await requestReplay(id, at(0));
  const unread = new Error('unreadable message');
  vi.spyOn(storedFixes, 'chunk').mockRejectedValue(unread);
  vi.spyOn(storedMessages, 'chunk').mockRejectedValue(unread);
  for (let n = 0; n < 3 * limits.units.replayMostFailures && (await row(id)); n += 1)
    await runReplays(at(60 + n));
  expect(await row(id)).toBeUndefined();
  const logged = await db.select().from(deviceLog).where(eq(deviceLog.vehicleId, id));
  expect(logged.some((one) => one.event === 'recompute.failed')).toBe(true);
});

it('keeps the open trip when the placed thread never began on a row the heard one did', async () => {
  const id = 'heard-began';
  await speedWatched(id);
  const drive = (second: number) => ({
    ...message(id, second, true, false),
    'position.speed': 50,
  });
  await send(
    Array.from({ length: 13 }, (_, i) => i * 10)
      .filter((second) => second !== 90)
      .map(drive),
    125,
  );
  Object.assign(units, { replayChunk: 2, replayChunksPerSweep: 1 });
  await requestReplay(id, at(0), undefined, true);
  await runReplays(at(126));
  expect(await row(id)).toMatchObject({ heardOnly: true, began: expect.any(String) });
  await send([drive(90)], 127);
  expect((await row(id))?.heardOnly).toBeFalsy();
  const broken = vi.spyOn(storedFixes, 'before').mockRejectedValue(new Error('placed broke'));
  for (let n = 0; n < 40 && !(await row(id))?.givenUp; n += 1) await runReplays(at(128));
  expect((await row(id))?.givenUp).toBe(true);
  broken.mockRestore();
  Object.assign(units, kept);
  for (let n = 0; n < 100 && (await row(id)); n += 1) await runReplays(at(129));
  await send([130, 140, 150, 160].map(drive), 165);
  await runSweeps(at(3_000));
  expect(await spansOf(id, 'trip')).toEqual([[0, 160]]);
});

it('fires an alarm once through the sweep after the heard thread was given up before its first step', async () => {
  const id = 'given-up-heard-alarm';
  const alertId = await watched(id);
  await apply({
    gateway: 't',
    sentAt: iso(5),
    positions: [0, 10, 20].map((second) => ({
      ...message(id, second, true, false),
      receivedAt: iso(5),
    })),
  });
  await requestReplay(id, at(0));
  failedHeardStarts.add(id);
  try {
    for (let n = 0; n < limits.units.replayMostFailures; n += 1) await runSweeps(at(50));
  } finally {
    failedHeardStarts.delete(id);
  }
  expect(await row(id)).toMatchObject({ heard: { givenUp: true } });
  await send([message(id, 100, false, true)], 105);
  expect(await row(id)).toBeDefined();
  for (let n = 0; n < 100 && (await row(id)); n += 1) await runSweeps(at(2_000));
  await runSweeps(at(2_000));
  const starts = (await firingsOf(alertId)).filter((one) => one.edge === 'start');
  expect(starts).toHaveLength(1);
  expect(starts[0]?.status).toBe('fired');
  expect(await actionsOf(starts[0]?.id ?? '')).toHaveLength(1);
});
