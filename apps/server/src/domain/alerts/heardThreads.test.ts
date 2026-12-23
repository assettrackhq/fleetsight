// The heard thread waits for its own recompute while the placed thread keeps feeding live: a heard
// alert behind a late message does not hold trips, speeds or a heard-only row's placed intervals.
import type { AlertBody, IngestPosition } from '@routly/contract';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('../ingest/engineInputs.js', async (original) => {
  const real = await original<typeof import('../ingest/engineInputs.js')>();
  return { ...real, engineInputs: vi.fn(real.engineInputs) };
});

const { db } = await import('../../db/client.js');
const { alert, alertAction, alertFiring, interval, vehicle } = await import('../../db/schema.js');
const { ingestBatch } = await import('../ingest/ingest.js');
const { engineInputs } = await import('../ingest/engineInputs.js');
const { saveAlert } = await import('./index.js');
const sensors = await import('../sensors/index.js');
const { pendingReplays, runReplays } = await import('../../adapters/engine/index.js');
const { and, asc, eq, inArray } = await import('drizzle-orm');

const { limits } = await import('../../config/limits.js');
const START = Date.UTC(2026, 4, 4, 12, 0, 0);
const S = 1_000;
const at = (second: number) => new Date(START + second * S);

const fix = (ident: string, second: number, speed: number, alarm: boolean): IngestPosition => ({
  ident,
  timestamp: at(second).toISOString(),
  receivedAt: at(second).toISOString(),
  'position.latitude': 59.33 + second / 100_000,
  'position.longitude': 18.06,
  'position.speed': speed,
  'position.direction': 0,
  'position.altitude': 20,
  params: { 'position.valid': true, 'jt808.status': 1, 'io.alarm': alarm },
});

const placeless = (ident: string, second: number, alarm: boolean): IngestPosition => ({
  ident,
  timestamp: at(second).toISOString(),
  receivedAt: at(second).toISOString(),
  'position.latitude': 0,
  'position.longitude': 0,
  'position.speed': 0,
  'position.direction': 0,
  'position.altitude': 0,
  params: { 'position.valid': true, 'jt808.status': 0, 'io.alarm': alarm },
});

async function send(positions: IngestPosition[], nowSecond: number) {
  vi.setSystemTime(at(nowSecond));
  await ingestBatch({ gateway: 't', sentAt: at(nowSecond).toISOString(), positions });
}

const TASK = { kind: 'task', assignee: null, note: '' } as const;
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

const seen = async (alertId: string) =>
  (
    await db
      .select()
      .from(alertFiring)
      .where(eq(alertFiring.alertId, alertId))
      .orderBy(asc(alertFiring.at), asc(alertFiring.edge))
  ).map((f) => [f.edge, (f.at.getTime() - START) / S, f.status]);

const trips = async (id: string) =>
  (
    await db
      .select()
      .from(interval)
      .where(and(eq(interval.vehicleId, id), eq(interval.type, 'trip')))
      .orderBy(asc(interval.begin))
  ).map((row) => [row.id, row.begin.getTime(), row.end.getTime()]);

async function watched(id: string) {
  await db.insert(vehicle).values({
    id,
    ident: id,
    name: id,
    protocol: 'jt808',
    trip: {
      movingKmh: 3,
      stillSeconds: 5,
      minMovingSeconds: 0,
      shortestSeconds: 0,
      leastKm: 0,
      gapMinutes: 15,
      idleShortestSeconds: 0,
    },
  });
  await sensors.createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  const sensor = await made(
    {
      trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' },
    },
    id,
  );
  const speed = await made(
    {
      trigger: { kind: 'speed', test: 'above', above: 90 },
      edges: ['start'],
    },
    id,
  );
  return { sensor, speed };
}

async function sweepsUntilDone(id: string, second = 40) {
  for (let n = 0; n < 50 && (await pendingReplays([id])).has(id); n += 1)
    await runReplays(at(second));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  Object.assign(limits.units, { replayImmediateBatchMessages: 0 });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('moves the trip and a speed alert at once while the heard thread waits, dropping no placed interval', async () => {
  const { sensor, speed } = await watched('heard-only-live');
  await send([fix('heard-only-live', 0, 50, false)], 5);
  await send([placeless('heard-only-live', 5, true), placeless('heard-only-live', 6, false)], 10);
  expect(await seen(sensor)).toEqual([
    ['end', 5, 'fired'],
    ['start', 5, 'fired'],
  ]);

  /// Late for the heard thread, on time for the placed one.
  await send([fix('heard-only-live', 1, 100, false)], 15);
  expect(await seen(speed)).toEqual([['start', 1, 'fired']]);
  const row = (await pendingReplays(['heard-only-live'])).get('heard-only-live');
  expect(row?.heardOnly).toBe(true);
  expect(row?.next).toBeUndefined();

  await send([fix('heard-only-live', 10, 0, false)], 20);
  const before = await trips('heard-only-live');
  expect(before.map(([, begin, end]) => [begin, end])).toEqual([
    [at(0).getTime(), at(1).getTime()],
  ]);

  await sweepsUntilDone('heard-only-live');
  expect((await pendingReplays(['heard-only-live'])).has('heard-only-live')).toBe(false);
  expect(await trips('heard-only-live')).toEqual(before);
  expect(await seen(sensor)).toEqual([
    ['end', 5, 'fired'],
    ['start', 5, 'fired'],
  ]);
});

it('keeps feeding the placed thread while a heard-only row already waits', async () => {
  const { sensor, speed } = await watched('heard-already-waits');
  await send([fix('heard-already-waits', 0, 50, false)], 5);
  await send(
    [placeless('heard-already-waits', 5, true), placeless('heard-already-waits', 6, false)],
    10,
  );
  await send([fix('heard-already-waits', 1, 50, false)], 15);
  expect(
    (await pendingReplays(['heard-already-waits'])).get('heard-already-waits')?.heardOnly,
  ).toBe(true);

  await send(
    [placeless('heard-already-waits', 15, true), placeless('heard-already-waits', 16, false)],
    20,
  );
  await send([fix('heard-already-waits', 11, 100, false)], 25);
  expect(await seen(speed)).toEqual([['start', 11, 'fired']]);
  await send([fix('heard-already-waits', 21, 0, false)], 30);
  const before = await trips('heard-already-waits');
  expect(before.map(([, begin, end]) => [begin, end])).toEqual([
    [at(0).getTime(), at(11).getTime()],
  ]);
  expect(await seen(sensor)).toEqual([
    ['end', 5, 'fired'],
    ['start', 5, 'fired'],
    ['end', 15, 'fired'],
    ['start', 15, 'fired'],
  ]);

  await sweepsUntilDone('heard-already-waits');
  expect((await pendingReplays(['heard-already-waits'])).has('heard-already-waits')).toBe(false);
  expect(await trips('heard-already-waits')).toEqual(before);
  expect(await seen(sensor)).toEqual([
    ['end', 5, 'fired'],
    ['start', 5, 'fired'],
    ['end', 15, 'fired'],
    ['start', 15, 'fired'],
  ]);
  expect(await seen(speed)).toEqual([['start', 11, 'fired']]);
});

it('turns a heard-only row into a full recompute when a late fix arrives', async () => {
  const { sensor, speed } = await watched('heard-then-late-fix');
  await send([fix('heard-then-late-fix', 10, 50, false)], 15);
  await send(
    [placeless('heard-then-late-fix', 20, true), placeless('heard-then-late-fix', 21, false)],
    25,
  );
  await send([fix('heard-then-late-fix', 15, 50, false)], 30);
  expect(
    (await pendingReplays(['heard-then-late-fix'])).get('heard-then-late-fix')?.heardOnly,
  ).toBe(true);

  await send([fix('heard-then-late-fix', 5, 100, false)], 35);
  const row = (await pendingReplays(['heard-then-late-fix'])).get('heard-then-late-fix');
  expect(row?.heardOnly).toBeUndefined();
  expect(row?.from).toBe(at(5).toISOString());
  expect(await seen(speed)).toEqual([]);

  await sweepsUntilDone('heard-then-late-fix');
  expect((await pendingReplays(['heard-then-late-fix'])).has('heard-then-late-fix')).toBe(false);
  expect(await seen(speed)).toEqual([['start', 5, 'fired']]);
  expect(await seen(sensor)).toEqual([
    ['end', 20, 'fired'],
    ['start', 20, 'fired'],
  ]);
  const rows = await db
    .select()
    .from(alertFiring)
    .where(eq(alertFiring.alertId, sensor))
    .orderBy(asc(alertFiring.at), asc(alertFiring.edge));
  const actions = await db
    .select()
    .from(alertAction)
    .where(
      inArray(
        alertAction.firingId,
        rows.map((row) => row.id),
      ),
    );
  expect(actions).toHaveLength(2);
});

it('still recomputes both threads for a late fix alone', async () => {
  const { sensor, speed } = await watched('late-fix-alone');
  await send([fix('late-fix-alone', 10, 50, false), fix('late-fix-alone', 15, 50, false)], 20);
  await send([placeless('late-fix-alone', 20, true), placeless('late-fix-alone', 21, false)], 25);
  expect(await seen(sensor)).toEqual([
    ['end', 20, 'fired'],
    ['start', 20, 'fired'],
  ]);

  await send([fix('late-fix-alone', 5, 100, false)], 30);
  expect(
    (await pendingReplays(['late-fix-alone'])).get('late-fix-alone')?.heardOnly,
  ).toBeUndefined();
  expect(await seen(speed)).toEqual([]);

  await sweepsUntilDone('late-fix-alone');
  expect((await pendingReplays(['late-fix-alone'])).has('late-fix-alone')).toBe(false);
  expect(await seen(speed)).toEqual([['start', 5, 'fired']]);
  expect(await seen(sensor)).toEqual([
    ['end', 20, 'fired'],
    ['start', 20, 'fired'],
  ]);
});

it('loses neither thread when the engine fails in the middle', async () => {
  const { sensor, speed } = await watched('engine-failure');
  await send([fix('engine-failure', 0, 50, false)], 5);
  await send([placeless('engine-failure', 5, true), placeless('engine-failure', 6, false)], 10);
  expect(await seen(sensor)).toEqual([
    ['end', 5, 'fired'],
    ['start', 5, 'fired'],
  ]);

  vi.mocked(engineInputs).mockRejectedValueOnce(new Error('engine broke'));
  await send([fix('engine-failure', 1, 100, false)], 15);
  const row = (await pendingReplays(['engine-failure'])).get('engine-failure');
  expect(row?.heardOnly).toBeUndefined();
  expect(row?.from).toBe(at(1).toISOString());

  await sweepsUntilDone('engine-failure');
  expect((await pendingReplays(['engine-failure'])).has('engine-failure')).toBe(false);
  expect(await seen(speed)).toEqual([['start', 1, 'fired']]);
  expect(await seen(sensor)).toEqual([
    ['end', 5, 'fired'],
    ['start', 5, 'fired'],
  ]);
});
