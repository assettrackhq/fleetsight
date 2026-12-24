// Sensor alerts and recomputes around wrong clocks, jumped fixes, sparse places, older REPLAY rows,
// recomputes that never began and units that wait for one.
import type { AlertBody, IngestPosition } from '@routly/contract';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('../../adapters/engine/alerts.js', async (original) => {
  const real = await original<typeof import('../../adapters/engine/alerts.js')>();
  return { ...real, alertsFor: vi.fn(real.alertsFor) };
});

vi.mock('../ingest/lookBack.js', async (original) => {
  const real = await original<typeof import('../ingest/lookBack.js')>();
  return { ...real, inputsFor: vi.fn(real.inputsFor) };
});

const { db } = await import('../../db/client.js');
const { alert, alertAction, alertFiring, calcState, interval, telemetry, vehicle } = await import(
  '../../db/schema.js'
);
const { ingestBatch } = await import('../ingest/ingest.js');
const { inputsFor } = await import('../ingest/lookBack.js');
const { limits } = await import('../../config/limits.js');
const { saveAlert, testAlert } = await import('./index.js');
const sensors = await import('../sensors/index.js');
const { pendingReplays, requestReplay, runReplays, storedFixes, storedMessages } = await import(
  '../../adapters/engine/index.js'
);
const { alertsFor } = await import('../../adapters/engine/alerts.js');
const { and, asc, eq } = await import('drizzle-orm');

const START = Date.UTC(2026, 4, 4, 8, 0, 0);
const S = 1_000;
const at = (second: number) => new Date(START + second * S);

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
  const now = new Date().toISOString();
  await ingestBatch({
    gateway: 't',
    sentAt: now,
    positions: late > 0 ? positions.map((p) => ({ ...p, receivedAt: now })) : positions,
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

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/// An alarm sensor and a sensor alert on it for one new unit.
async function watched(id: string, edges: ('start' | 'end')[] = ['start', 'end']) {
  await unit(id);
  await alarmSensor(id);
  return async () =>
    await made({
      trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' },
      units: { unitIds: [id], groupIds: [] },
      edges,
    });
}

async function recompute(id: string, now: Date) {
  await requestReplay(id, new Date(0));
  for (let n = 0; n < 50 && (await pendingReplays([id])).has(id); n += 1) await runReplays(now);
}

it('judges a message stamped ahead against the time it was received, not today', async () => {
  const alerted = await watched('ranahead');
  const id = await alerted();
  await sendLate([placeless('ranahead', 1300, { 'io.alarm': true })], at(0));
  await sendLate(
    fixes(
      'ranahead',
      1100,
      1100,
      () => 50,
      () => ({ 'io.alarm': false }),
    ),
    at(1105),
  );
  expect((await pendingReplays(['ranahead'])).has('ranahead')).toBe(false);
  await recompute('ranahead', at(1400));
  expect(await seen(id)).toEqual([]);
  const test = await testAlert(id, 'ranahead', 1, at(3600));
  if (!test || 'error' in test) throw new Error(JSON.stringify(test));
  expect(test.firings).toEqual([]);
});

/// The alarm is on from 30 to 70, and the fix it starts on is 200 km off.
const jumped = (ident: string) =>
  fixes(
    ident,
    0,
    100,
    () => 50,
    (s) => ({ 'io.alarm': s >= 30 && s < 70 }),
  ).map((p) => (p.timestamp === at(30).toISOString() ? { ...p, 'position.latitude': 61.13 } : p));

const whereabouts = async (alertId: string) =>
  (await firingsOf(alertId)).map(
    (f) => f.trigger as { lat: number | null; distance: number | null },
  );

it('gives a sensor alert no place from a jumped fix, live, recomputed and tested', async () => {
  const near = (found: { lat: number | null; distance: number | null }[]) => {
    expect(found).toHaveLength(2);
    for (const one of found) {
      expect(one.lat ?? 59.33).toBeLessThan(60);
      expect(one.distance ?? 0).toBeLessThan(1);
    }
  };
  const live = await (await watched('jumplive'))();
  await send(jumped('jumplive'));
  near(await whereabouts(live));

  const alerted = await watched('jumpagain');
  await send(jumped('jumpagain'));
  const again = await alerted();
  const test = await testAlert(again, 'jumpagain', 1, at(3600));
  if (!test || 'error' in test) throw new Error(JSON.stringify(test));
  for (const one of test.firings) expect(JSON.stringify(one)).not.toContain('61.13');
  await recompute('jumpagain', at(200));
  near(await whereabouts(again));
});

it('reads no placeless message for the placed chunk of a recompute', async () => {
  const alerted = await watched('sparse');
  await send([
    ...fixes(
      'sparse',
      0,
      1000,
      () => 50,
      () => ({ 'io.alarm': false }),
      250,
    ),
    ...Array.from({ length: 100 }, (_, i) => placeless('sparse', 5 + i * 9, { 'io.alarm': false })),
  ]);
  await alerted();
  const chunk = units.replayChunk;
  vi.mocked(inputsFor).mockClear();
  try {
    units.replayChunk = 10;
    await recompute('sparse', at(1100));
  } finally {
    units.replayChunk = chunk;
  }
  const sizes = vi
    .mocked(inputsFor)
    .mock.calls.flatMap(([asked]) => asked.map((a) => a.rows.length));
  expect(sizes.length).toBeGreaterThan(0);
  expect(Math.max(...sizes)).toBeLessThanOrEqual(10);
});

it('does not act twice on an episode judged while a row without a heard cursor waited', async () => {
  const id = await (await watched('oldrow', ['start']))();
  await send([
    placeless('oldrow', 80, { 'io.alarm': true }),
    placeless('oldrow', 100, { 'io.alarm': true }),
  ]);
  await db.insert(calcState).values({
    deviceKey: 'oldrow',
    name: 'replay',
    state: {
      from: at(0).toISOString(),
      ask: 'old-ask',
      live: at(100).toISOString(),
      liveFrom: at(80).toISOString(),
    },
  });
  const acted = async () => {
    const rows = await firingsOf(id);
    const actions = await Promise.all(rows.map((f) => actionsOf(f.id)));
    return actions.flat().length;
  };
  expect(await acted()).toBe(1);
  /// Late, and ends the episode in its middle: the recompute finds a second start at 100.
  await send([placeless('oldrow', 90, { 'io.alarm': false })], 20_000);
  for (let n = 0; n < 50 && (await pendingReplays(['oldrow'])).has('oldrow'); n += 1)
    await runReplays(at(200));
  expect((await seen(id)).map(([edge, second]) => [edge, second])).toContainEqual(['start', 100]);
  expect(await acted()).toBe(1);
});

it('keeps every interval when a recompute that never began is given up', async () => {
  const alerted = await watched('neverbegan');
  await send([
    ...fixes(
      'neverbegan',
      0,
      600,
      () => 50,
      () => ({ 'io.alarm': false }),
    ),
    ...fixes(
      'neverbegan',
      610,
      1200,
      () => 0,
      () => ({ 'io.alarm': false }),
    ),
  ]);
  await alerted();
  const written = async () =>
    (await db.select().from(interval).where(eq(interval.vehicleId, 'neverbegan'))).length;
  const before = await written();
  expect(before).toBeGreaterThan(0);
  await requestReplay('neverbegan', new Date(0));
  const most = units.replayMostFailures;
  vi.mocked(alertsFor).mockRejectedValueOnce(new Error('alerts broke'));
  try {
    units.replayMostFailures = 1;
    await runReplays(at(1300));
  } finally {
    units.replayMostFailures = most;
  }
  expect((await pendingReplays(['neverbegan'])).has('neverbegan')).toBe(false);
  expect(await written()).toBe(before);
});

it('writes the sensor columns of a fix whose unit goes to a recompute', async () => {
  const alerted = await watched('waitingcols');
  await sensors.createSensor('waitingcols', { name: 'Ign', type: 'ignition', formula: 'io.ign' });
  await alerted();
  await send([placeless('waitingcols', 1000, { 'io.alarm': false })]);
  await sendLate(
    fixes(
      'waitingcols',
      0,
      0,
      () => 50,
      () => ({ 'io.ign': true }),
    ),
    at(1010),
  );
  expect((await pendingReplays(['waitingcols'])).has('waitingcols')).toBe(true);
  const [row] = await db
    .select()
    .from(telemetry)
    .where(and(eq(telemetry.ident, 'waitingcols'), eq(telemetry.at, at(0))));
  expect(row?.acc).toBe(true);
});

it('takes the heard thread up again when a message arrives after it was given up', async () => {
  const alerted = await watched('revived', ['start']);
  await send(
    fixes(
      'revived',
      0,
      100,
      () => 50,
      () => ({ 'io.alarm': false }),
    ),
  );
  const id = await alerted();
  const kept = { ...units };
  try {
    Object.assign(units, { replayChunk: 3, replayChunksPerSweep: 1, replayMostFailures: 1 });
    await requestReplay('revived', new Date(0));
    await runReplays(at(110));
    const broken = vi
      .spyOn(storedMessages, 'chunk')
      .mockRejectedValueOnce(new Error('heard broke'));
    await runReplays(at(110));
    broken.mockRestore();
    expect((await pendingReplays(['revived'])).get('revived')?.heard?.givenUp).toBe(true);
    await send([placeless('revived', 200, { 'io.alarm': true })]);
    units.replayChunksPerSweep = 100;
    for (let n = 0; n < 50 && (await pendingReplays(['revived'])).has('revived'); n += 1)
      await runReplays(at(210));
  } finally {
    Object.assign(units, kept);
  }
  expect(await seen(id)).toContainEqual(['start', 200, 'fired']);
});

it('keeps the heard thread of an older row whose placed thread is given up', async () => {
  const alerted = await watched('oldfails', ['start']);
  await send([
    ...fixes(
      'oldfails',
      0,
      40,
      () => 50,
      () => ({ 'io.alarm': false }),
    ),
    placeless('oldfails', 50, { 'io.alarm': true }),
  ]);
  const id = await alerted();
  await db.insert(calcState).values({
    deviceKey: 'oldfails',
    name: 'replay',
    state: {
      from: at(0).toISOString(),
      ask: 'old-ask',
      next: at(0).toISOString(),
      after: false,
      prior: null,
      began: at(0).toISOString(),
    },
  });
  const most = units.replayMostFailures;
  vi.spyOn(storedFixes, 'chunk').mockRejectedValueOnce(new Error('placed broke'));
  try {
    units.replayMostFailures = 1;
    for (let n = 0; n < 20 && (await pendingReplays(['oldfails'])).has('oldfails'); n += 1)
      await runReplays(at(100));
  } finally {
    units.replayMostFailures = most;
  }
  expect((await seen(id)).map(([edge, second]) => [edge, second])).toEqual([['start', 50]]);
});
