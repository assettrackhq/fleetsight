// The fifth review round: pending starts survive the sweep's clock until their messages arrive,
// a swept episode is found by each alert, and each thread of a recompute keeps its own start.
import type { AlertBody, IngestPosition } from '@routly/contract';
import { PglitePreparedQuery } from 'drizzle-orm/pglite';
import type { NormalizedMessage } from 'fleet-telematics-engine';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { db } = await import('../../db/client.js');
const { alert, alertAction, alertFiring, calcState, interval, vehicle } = await import(
  '../../db/schema.js'
);
const { apply, ingestBatch, settleOwed } = await import('../ingest/ingest.js');
const { limits } = await import('../../config/limits.js');
const { saveAlert } = await import('./index.js');
const sensors = await import('../sensors/index.js');
const { alertsFor, closedAlertEnds, feed, pendingReplays, REPLAY, requestReplay, runReplays } =
  await import('../../adapters/engine/index.js');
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

const actionsFor = async (firingId: string) =>
  (
    await db
      .select()
      .from(alertAction)
      .where(inArray(alertAction.firingId, [firingId]))
  ).length;

async function finish(id: string, now: number) {
  for (let n = 0; n < 100 && (await pendingReplays([id])).has(id); n += 1) await runSweeps(at(now));
  expect((await pendingReplays([id])).has(id), `the recompute of ${id} finished`).toBe(false);
  vi.setSystemTime(at(now));
  await runSweeps(at(now));
}

const placed = (
  ident: string,
  second: number,
  params: Record<string, number | string | boolean> = {},
): IngestPosition => ({
  ...placeless(ident, second),
  'position.latitude': 59.33 + second / 100_000,
  'position.longitude': 18.06,
  'position.speed': 50,
  params: { 'position.valid': true, 'jt808.status': 1, ...params },
});

/// The statements `work` sends to the database, with the values they bind.
async function statementsOf(
  work: () => Promise<unknown>,
): Promise<{ query: string; params: unknown[] }[]> {
  const queries: { query: string; params: unknown[] }[] = [];
  const execute = PglitePreparedQuery.prototype.execute;
  PglitePreparedQuery.prototype.execute = function (
    this: unknown,
    ...args: Parameters<typeof execute>
  ) {
    queries.push({
      query: (this as { queryString?: string }).queryString ?? '',
      params: [...((this as { params?: unknown[] }).params ?? [])],
    });
    return execute.apply(this as never, args);
  } as typeof execute;
  try {
    await work();
  } finally {
    PglitePreparedQuery.prototype.execute = execute;
  }
  return queries;
}

const units = limits.units as { replayChunk: number; replayChunksPerSweep: number };
const chunks = { ...units };

const message = (id: string, second: number): NormalizedMessage => ({
  deviceId: id,
  ident: id,
  timestamp: at(second),
  serverTimestamp: at(second),
  lat: 59.33 + second / 100_000,
  lon: 18.06,
  altitude: 20,
  speed: 50,
  course: 45,
  satellites: null,
  hdop: null,
  positionValid: true,
  ignition: false,
  movement: null,
  gsmSignal: null,
  batteryVoltage: null,
  externalVoltage: null,
  fuelLevel: null,
  mileage: null,
  rawData: {},
});

beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));
afterEach(() => {
  Object.assign(units, chunks);
  vi.useRealTimers();
});

it('keeps a pending start through a sweep until its delayed upload arrives', async () => {
  const id = 'pending-upload';
  await unit(id);
  await sensors.createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  const alarm = await made(
    id,
    { kind: 'sensor', sensor: 'Alarm', test: 'on' },
    { forAtLeastS: 1_200, ignoreUnderS: 0 },
    ['start'],
  );
  await send([placeless(id, 0, { 'io.alarm': true })], 5);
  await send([placeless(id, 600, { 'io.alarm': true })], 605);
  vi.setSystemTime(at(1_800));
  await runSweeps(at(1_800));
  expect(await intervalsOf(id, alarm)).toEqual([]);
  expect(await firings(alarm)).toEqual([]);
  const [state] = await db
    .select()
    .from(calcState)
    .where(eq(calcState.name, `interval:alert-${alarm}`));
  expect(
    Object.values(
      state?.state as Record<string, { openedAt?: string; pendingSince?: string }>,
    ).some((part) => part.pendingSince === iso(0) && part.openedAt === undefined),
  ).toBe(true);

  await send(
    Array.from({ length: 14 }, (_, i) => placeless(id, 660 + i * 60, { 'io.alarm': true })),
    1_860,
  );
  await finish(id, 3_000);
  const starts = (await firings(alarm)).filter((f) => f.edge === 'start');
  expect(starts).toHaveLength(1);
  expect(starts[0]?.status).toBe('fired');
  expect(await actionsFor(starts[0]?.id ?? '')).toBe(1);
});

it('finds a swept episode by the alert own last reading', async () => {
  const id = 'swept-alert';
  await unit(id);
  await sensors.createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  const alarm = await made(id, { kind: 'sensor', sensor: 'Alarm', test: 'on' }, undefined, [
    'start',
  ]);
  await send([placeless(id, 0, { 'io.alarm': true })], 5);
  await send(
    Array.from({ length: 14 }, (_, i) => placeless(id, 60 + i * 60, { 'io.temperature': 5 })),
    845,
  );
  vi.setSystemTime(at(930));
  await runSweeps(at(930));
  expect(await intervalsOf(id, alarm)).toEqual([[0, 0]]);
  await send([placeless(id, 890, { 'io.alarm': true })], 950);
  await finish(id, 2_000);
  expect(await intervalsOf(id, alarm)).toEqual([[0, 890]]);
  const starts = (await firings(alarm)).filter((f) => f.edge === 'start');
  expect(starts).toHaveLength(1);
  expect(starts[0]?.status).toBe('fired');
  expect(await actionsFor(starts[0]?.id ?? '')).toBe(1);
});

it('does not ask a recompute for a genuine off and then on arriving live', async () => {
  const id = 'genuine-live';
  await unit(id);
  await sensors.createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  const alarm = await made(
    id,
    { kind: 'sensor', sensor: 'Alarm', test: 'on' },
    { ignoreUnderS: 0 },
    ['start'],
  );
  await send([placeless(id, 0, { 'io.alarm': true })], 5);
  await send([placeless(id, 60, { 'io.alarm': false })], 65);
  vi.setSystemTime(at(520));
  await runSweeps(at(520));
  await send([placeless(id, 530, { 'io.alarm': true })], 535);
  expect((await pendingReplays([id])).has(id)).toBe(false);
  await finish(id, 2_000);
  expect(await intervalsOf(id, alarm)).toEqual([
    [0, 0],
    [530, 530],
  ]);
});

it('does not grow a begun heard list for 100 current-fix batches, but records a late held batch', async () => {
  const id = 'heard-current-fix';
  await unit(id);
  await sensors.createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  await made(id, { kind: 'sensor', sensor: 'Alarm', test: 'on' });
  await db.insert(calcState).values({
    deviceKey: id,
    name: REPLAY,
    state: {
      from: iso(0),
      began: iso(0),
      heardOnly: true,
      live: iso(100),
      liveFrom: iso(100),
      heard: { live: iso(100), liveFrom: iso(100), next: iso(0) },
    },
  });
  const covering = await alertsFor([id]);
  for (let i = 0; i < 100; i += 1) {
    const second = 110 + i * 10;
    const entry = { vehicleId: id, organizationId: id, messages: [message(id, second)] };
    await feed([entry], [entry], new Map(), new Map(), covering, at(second + 1));
  }
  expect((await pendingReplays([id])).get(id)?.heard?.unheard ?? []).toEqual([]);

  const lateId = 'heard-late-batch';
  await unit(lateId);
  await sensors.createSensor(lateId, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  await made(lateId, { kind: 'sensor', sensor: 'Alarm', test: 'on' });
  await db.insert(calcState).values({
    deviceKey: lateId,
    name: REPLAY,
    state: {
      from: iso(0),
      began: iso(0),
      heardOnly: true,
      live: iso(0),
      liveFrom: iso(0),
      heard: { live: iso(500), liveFrom: iso(500), next: iso(0) },
    },
  });
  const lateCovering = await alertsFor([lateId]);
  const lateEntry = {
    vehicleId: lateId,
    organizationId: lateId,
    messages: [message(lateId, 200)],
  };
  await feed([lateEntry], [lateEntry], new Map(), new Map(), lateCovering, at(205));
  expect((await pendingReplays([lateId])).get(lateId)?.heard?.unheard ?? []).toContainEqual([
    iso(200),
    iso(200),
  ]);
});

it('adds no interval read for a live batch of 20 units', async () => {
  const ids = Array.from({ length: 20 }, (_, i) => `live-query-${i}`);
  for (const id of ids) {
    await unit(id);
    await sensors.createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
    await made(id, { kind: 'sensor', sensor: 'Alarm', test: 'on' });
  }
  vi.setSystemTime(at(30));
  await runSweeps(at(30));
  const queries = await statementsOf(() =>
    send(
      ids.map((id) => placeless(id, 40, { 'io.alarm': true })),
      50,
    ),
  );
  const readsEnds = ({ query }: { query: string }) =>
    /\b(from|join)\s+"interval"/i.test(query) && /max\(/i.test(query);
  const ends = await statementsOf(() =>
    closedAlertEnds([{ vehicleId: 'live-query-0', types: ['alert-one'], since: at(0) }]),
  );
  expect(ends.filter(readsEnds)).toHaveLength(1);
  const intervalReads = queries.filter(readsEnds);
  expect(intervalReads).toEqual([]);
  const replayReads = queries.filter(
    ({ query, params }) => /from\s+"calc_state"/i.test(query) && params.includes('replay'),
  );
  expect(replayReads.length).toBeGreaterThan(0);
  expect(
    replayReads.filter(({ params }) => params.filter((value) => value !== 'replay').length === 1),
  ).toEqual([]);
  expect(queries.length).toBeGreaterThan(0);
});

it('splits an episode when a late off arrives between its on readings', async () => {
  const id = 'split-late-off';
  await unit(id, { ...TRIP, gapMinutes: 1 });
  await sensors.createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  const alarm = await made(
    id,
    { kind: 'sensor', sensor: 'Alarm', test: 'on' },
    { ignoreUnderS: 0 },
    ['start', 'end'],
  );
  vi.setSystemTime(at(207));
  await apply({
    gateway: 't',
    sentAt: iso(207),
    positions: [
      placeless(id, 146, { 'io.alarm': true }),
      placeless(id, 195, { 'io.alarm': true }),
    ].map((p) => ({ ...p, receivedAt: iso(207) })),
  });
  await requestReplay(id, new Date(0));
  await runSweeps(at(207));
  await send([placeless(id, 187, { 'io.alarm': false })], 4_000);
  await finish(id, 4_001);
  expect(await intervalsOf(id, alarm)).toEqual([
    [146, 146],
    [195, 195],
  ]);
  const starts = (await firings(alarm)).filter((f) => f.edge === 'start');
  expect(starts.map((f) => [(f.at.getTime() - START) / S, f.status])).toEqual([
    [146, 'fired'],
    [195, 'late'],
  ]);
  const actions = await db
    .select()
    .from(alertAction)
    .where(
      inArray(
        alertAction.firingId,
        starts.map((f) => f.id),
      ),
    );
  expect(actions).toHaveLength(1);
});

it('does not read an alert interval end older than the bound', async () => {
  const id = 'interval-old-bound';
  await unit(id);
  const first = at(3 * 86_400);
  const since = new Date(first.getTime() - 86_400_000);
  await db.insert(interval).values([
    {
      id: `old-${id}`,
      vehicleId: id,
      type: `alert-${id}`,
      begin: at(0),
      end: new Date(since.getTime() - 1),
      metrics: {},
    },
    {
      id: `other-${id}`,
      vehicleId: id,
      type: 'alert-other',
      begin: at(0),
      end: first,
      metrics: {},
    },
  ]);
  const none = await closedAlertEnds([{ vehicleId: id, types: [`alert-${id}`], since }]);
  expect(none.size).toBe(0);

  await db.insert(interval).values({
    id: `new-${id}`,
    vehicleId: id,
    type: `alert-${id}`,
    begin: at(1),
    end: first,
    metrics: {},
  });
  const found = await closedAlertEnds([{ vehicleId: id, types: [`alert-${id}`], since }]);
  expect(found.get(id)?.get(`alert-${id}`)).toEqual(first);
});

const startsOf = async (alertId: string) =>
  (await firings(alertId))
    .filter((f) => f.edge === 'start')
    .map((f) => [(f.at.getTime() - START) / S, f.status]);

async function alarmed(id: string, trip: Record<string, unknown>, timing: AlertBody['timing']) {
  await unit(id, trip);
  await sensors.createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  return made(id, { kind: 'sensor', sensor: 'Alarm', test: 'on' }, timing, ['start']);
}

const quiet = (id: string, from: number, to: number) =>
  Array.from({ length: Math.floor((to - from) / 60) + 1 }, (_, i) =>
    placeless(id, from + i * 60, { 'io.temperature': 5 }),
  );

it('joins a swept episode the alert ignores longer than the unit gap', async () => {
  const id = 'swept-long-ignore';
  const alarm = await alarmed(id, { ...TRIP, gapMinutes: 5 }, { ignoreUnderS: 1_800 });
  await send([placeless(id, 0, { 'io.alarm': true })], 5);
  await send(quiet(id, 60, 1_440), 1_445);
  await runSweeps(at(1_860));
  expect(await intervalsOf(id, alarm)).toEqual([[0, 0]]);
  await send([placeless(id, 1_500, { 'io.alarm': true })], 1_865);
  await finish(id, 6_000);
  expect(await intervalsOf(id, alarm)).toEqual([[0, 1_500]]);
  expect(await startsOf(alarm)).toEqual([[0, 'fired']]);
});

it.each([false, true])(
  'notifies once when a reading follows a swept episode before its recompute, late fix: %s',
  async (withFix) => {
    const id = `swept-then-live-${withFix}`;
    const alarm = await alarmed(id, TRIP, { ignoreUnderS: 0 });
    if (withFix) await send([placed(id, -30), placed(id, -10)], -5);
    await send([placeless(id, 0, { 'io.alarm': true })], 5);
    await send(quiet(id, 60, 840), 845);
    await runSweeps(at(930));
    expect(await intervalsOf(id, alarm)).toEqual([[0, 0]]);
    await send(
      [...(withFix ? [placed(id, -20)] : []), placeless(id, 890, { 'io.alarm': true })],
      950,
    );
    await send([placeless(id, 960, { 'io.alarm': true })], 962);
    await send([placeless(id, 1_020, { 'io.alarm': true })], 1_022);
    expect(await startsOf(alarm)).toEqual([[0, 'fired']]);
    await finish(id, 4_000);
    expect(await intervalsOf(id, alarm)).toEqual([[0, 1_020]]);
    expect(await startsOf(alarm)).toEqual([[0, 'fired']]);
  },
);

it('fires a new episode that began while the heard messages waited', async () => {
  const id = 'swept-then-new';
  const alarm = await alarmed(id, TRIP, { ignoreUnderS: 0 });
  await send([placeless(id, 0, { 'io.alarm': true })], 5);
  await send(quiet(id, 60, 840), 845);
  await runSweeps(at(930));
  await send([placeless(id, 890, { 'io.alarm': true })], 950);
  await send([placeless(id, 955, { 'io.alarm': false })], 956);
  await send([placeless(id, 960, { 'io.alarm': true })], 962);
  await finish(id, 4_000);
  expect(await intervalsOf(id, alarm)).toEqual([
    [0, 890],
    [960, 960],
  ]);
  expect(await startsOf(alarm)).toEqual([
    [0, 'fired'],
    [960, 'fired'],
  ]);
});

it('does not start a recompute at a pending start its alert would drop', async () => {
  const id = 'spent-pending';
  const alarm = await alarmed(id, TRIP, { forAtLeastS: 600, ignoreUnderS: 0 });
  const day = 86_400;
  await send([placeless(id, 0, { 'io.alarm': true })], 5);
  await runSweeps(at(2_000));
  await send(quiet(id, 20 * day, 20 * day + 120), 20 * day + 125);
  Object.assign(units, { replayChunk: 1, replayChunksPerSweep: 1 });
  await send([placeless(id, 20 * day + 80, { 'io.temperature': 5 })], 20 * day + 126);
  for (let n = 0; n < 100 && (await pendingReplays([id])).has(id); n += 1)
    await runReplays(at(20 * day + 130));
  expect((await pendingReplays([id])).has(id)).toBe(false);
  Object.assign(units, chunks);
  await finish(id, 20 * day + 200);
  expect(await startsOf(alarm)).toEqual([]);
});

it('rewinds only the heard thread for a late message without a place', async () => {
  const id = 'heard-rewinds';
  const alarm = await alarmed(id, TRIP, { ignoreUnderS: 0 });
  await send(
    Array.from({ length: 12 }, (_, i) => placed(id, i * 10, { 'io.alarm': false })),
    115,
  );
  await requestReplay(id, new Date(0));
  Object.assign(units, { replayChunk: 3, replayChunksPerSweep: 5 });
  await runReplays(at(115));
  const before = (await pendingReplays([id])).get(id);
  expect(Date.parse(before?.next ?? '')).toBeGreaterThan(at(45).getTime());
  const trips = async () =>
    (await db.select().from(interval).where(eq(interval.vehicleId, id))).filter(
      (row) => row.type === 'trip',
    ).length;
  const states = async () =>
    (await db.select().from(calcState).where(eq(calcState.deviceKey, id)))
      .filter((row) => row.name !== REPLAY && row.name !== `interval:alert-${alarm}`)
      .map((row) => row.name)
      .sort();
  const kept = [await trips(), await states()];
  await send([placeless(id, 15, { 'io.alarm': true })], 116);
  const after = (await pendingReplays([id])).get(id);
  expect(after).toMatchObject({ next: before?.next, from: before?.from, heard: { from: iso(15) } });
  Object.assign(units, { replayChunk: 1, replayChunksPerSweep: 1 });
  await runReplays(at(116));
  expect((await pendingReplays([id])).get(id)?.next).toBe(before?.next);
  expect([await trips(), await states()]).toEqual(kept);
  Object.assign(units, chunks);
  await finish(id, 4_000);
  expect(await intervalsOf(id, alarm)).toEqual([[15, 15]]);
  expect(await startsOf(alarm)).toEqual([[15, 'fired']]);
});

it('owes each thread its own start after an interrupted batch', async () => {
  const id = 'owed-apart';
  const alarm = await alarmed(id, TRIP, { ignoreUnderS: 0 });
  vi.setSystemTime(at(5_000));
  await db.insert(interval).values({
    id: `trip-${id}`,
    vehicleId: id,
    type: 'trip',
    begin: at(1_000),
    end: at(1_100),
    partitionKey: '2026-05',
    metrics: {},
  });
  const { owed } = await apply({
    gateway: 't',
    sentAt: iso(5_000),
    positions: [placeless(id, 500, { 'io.alarm': true }), placed(id, 4_000)].map((p) => ({
      ...p,
      receivedAt: iso(5_000),
    })),
  });
  await settleOwed(owed);
  expect((await pendingReplays([id])).get(id)).toMatchObject({
    from: iso(4_000),
    heard: { from: iso(500) },
  });
  await finish(id, 5_001);
  const trips = await db
    .select()
    .from(interval)
    .where(eq(interval.id, `trip-${id}`));
  expect(trips).toHaveLength(1);
  expect(await intervalsOf(id, alarm)).toEqual([[500, 500]]);
});

it('owes only the heard thread for an interrupted batch without a place', async () => {
  const id = 'owed-heard';
  const alarm = await alarmed(id, TRIP, { ignoreUnderS: 0 });
  vi.setSystemTime(at(600));
  const { owed } = await apply({
    gateway: 't',
    sentAt: iso(600),
    positions: [{ ...placeless(id, 500, { 'io.alarm': true }), receivedAt: iso(600) }],
  });
  await settleOwed(owed);
  expect((await pendingReplays([id])).get(id)).toMatchObject({ from: iso(500), heardOnly: true });
  await finish(id, 4_000);
  expect(await intervalsOf(id, alarm)).toEqual([[500, 500]]);
});
