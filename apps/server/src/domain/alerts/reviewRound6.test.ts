// The sixth review round: the earlier of a late and swept ask is kept, and a stale waiting start
// is not reached back to.
import type { AlertBody, IngestPosition } from '@routly/contract';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { db } = await import('../../db/client.js');
const { alert, alertAction, alertFiring, calcState, interval, vehicle } = await import(
  '../../db/schema.js'
);
const { ingestBatch } = await import('../ingest/ingest.js');
const { saveAlert } = await import('./index.js');
const sensors = await import('../sensors/index.js');
const { pendingReplays, storedMessages } = await import('../../adapters/engine/index.js');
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
  actions: AlertBody['actions'] = [TASK],
) {
  const saved = await saveAlert(
    {
      name: 'Test',
      level: 'high',
      actions,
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

/// One start notifies per episode; any other start found inside it is kept and acts on nothing.
async function toldOnce(alertId: string, episodes: [number, number][]) {
  const starts = (await firings(alertId)).filter((f) => f.edge === 'start');
  const told: number[] = [];
  for (const start of starts) {
    const second = (start.at.getTime() - START) / S;
    const episode = episodes.findIndex(([begin, end]) => second >= begin && second <= end);
    expect(episode, `start at ${second} is inside an episode`).toBeGreaterThanOrEqual(0);
    const fired = start.status === 'fired';
    expect(await actionsFor(start.id)).toBe(fired ? 1 : 0);
    if (fired) told.push(episode);
  }
  expect(told.sort()).toEqual(episodes.map((_, i) => i));
}

async function finish(id: string, now: number) {
  for (let n = 0; n < 100 && (await pendingReplays([id])).has(id); n += 1) await runSweeps(at(now));
  vi.setSystemTime(at(now));
  await runSweeps(at(now));
  expect((await pendingReplays([id])).has(id), `unit ${id} finished`).toBe(false);
}

beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('keeps one alarm start when a live reading follows a swept ask', async () => {
  const id = 'swept-then-live';
  await unit(id);
  await sensors.createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  const alarm = await made(
    id,
    { kind: 'sensor', sensor: 'Alarm', test: 'on' },
    { ignoreUnderS: 0 },
    ['start'],
  );
  await send([placeless(id, 0, { 'io.alarm': true })], 5);
  await send(
    Array.from({ length: 14 }, (_, i) => placeless(id, 60 + i * 60, { 'io.temperature': 5 })),
    845,
  );
  vi.setSystemTime(at(930));
  await runSweeps(at(930));
  await send([placeless(id, 890, { 'io.alarm': true })], 950);
  await send([placeless(id, 960, { 'io.alarm': true })], 962);
  await finish(id, 2_000);
  const starts = (await firings(alarm)).filter((f) => f.edge === 'start');
  expect(starts).toHaveLength(1);
  expect(starts[0]?.status).toBe('fired');
  expect(await actionsFor(starts[0]?.id ?? '')).toBe(1);
  expect(await intervalsOf(id, alarm)).toEqual([[0, 960]]);
});

it('fires an unrelated second sensor once after a swept ask', async () => {
  const id = 'swept-second-sensor';
  await unit(id);
  await sensors.createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  await sensors.createSensor(id, {
    name: 'Temperature',
    type: 'custom',
    formula: 'io.temperature',
  });
  const alarm = await made(
    id,
    { kind: 'sensor', sensor: 'Alarm', test: 'on' },
    { ignoreUnderS: 0 },
    ['start'],
  );
  const temp = await made(
    id,
    { kind: 'sensor', sensor: 'Temperature', test: 'above', above: 8 },
    { ignoreUnderS: 0 },
    ['start'],
  );
  await send([placeless(id, 0, { 'io.alarm': true })], 5);
  await send(
    Array.from({ length: 14 }, (_, i) => placeless(id, 60 + i * 60, { 'io.temperature': 5 })),
    845,
  );
  vi.setSystemTime(at(930));
  await runSweeps(at(930));
  await send([placeless(id, 890, { 'io.alarm': true })], 950);
  await send([placeless(id, 960, { 'io.alarm': true, 'io.temperature': 12 })], 962);
  await finish(id, 2_000);
  const tempStarts = (await firings(temp)).filter((f) => f.edge === 'start');
  expect(tempStarts).toHaveLength(1);
  expect(await actionsFor(tempStarts[0]?.id ?? '')).toBe(1);
  const alarmStarts = (await firings(alarm)).filter((f) => f.edge === 'start');
  expect(alarmStarts).toHaveLength(1);
  expect(await actionsFor(alarmStarts[0]?.id ?? '')).toBe(1);
  expect(await intervalsOf(id, alarm)).toEqual([[0, 960]]);
  expect(await intervalsOf(id, temp)).toEqual([[960, 960]]);
});

it('keeps one alarm start for a swept reading stamped before the last unit message', async () => {
  const id = 'swept-before-last';
  await unit(id);
  await sensors.createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  const alarm = await made(
    id,
    { kind: 'sensor', sensor: 'Alarm', test: 'on' },
    { ignoreUnderS: 0 },
    ['start'],
  );
  await send([placeless(id, 0, { 'io.alarm': true })], 5);
  await send(
    Array.from({ length: 14 }, (_, i) => 60 + i * 60)
      .filter((second) => second !== 600)
      .map((second) => placeless(id, second, { 'io.temperature': 5 })),
    845,
  );
  vi.setSystemTime(at(930));
  await runSweeps(at(930));
  await send([placeless(id, 600, { 'io.alarm': true })], 950);
  await send([placeless(id, 960, { 'io.alarm': true })], 962);
  await finish(id, 2_000);
  const starts = (await firings(alarm)).filter((f) => f.edge === 'start');
  expect(starts).toHaveLength(1);
  expect(starts[0]?.status).toBe('fired');
  expect(await actionsFor(starts[0]?.id ?? '')).toBe(1);
  expect(await intervalsOf(id, alarm)).toEqual([[0, 960]]);
});

it('asks from the earlier of a late and a swept replay', async () => {
  const id = 'earlier-ask';
  await unit(id, { ...TRIP, gapMinutes: 5 });
  await sensors.createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  const alarm = await made(
    id,
    { kind: 'sensor', sensor: 'Alarm', test: 'on' },
    { ignoreUnderS: 1_800 },
    ['start'],
  );
  await send([placeless(id, 0, { 'io.alarm': true })], 5);
  await send(
    Array.from({ length: 24 }, (_, i) => placeless(id, 60 + i * 60, { 'io.temperature': 5 })),
    1_445,
  );
  vi.setSystemTime(at(1_860));
  await runSweeps(at(1_860));
  await send([placeless(id, 1_500, { 'io.alarm': true })], 1_865);
  await finish(id, 4_000);
  const starts = (await firings(alarm)).filter((f) => f.edge === 'start');
  expect(starts).toHaveLength(1);
  expect(starts[0]?.status).toBe('fired');
  expect(await actionsFor(starts[0]?.id ?? '')).toBe(1);
  expect(await intervalsOf(id, alarm)).toEqual([[0, 1_500]]);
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

it('recomputes a stale waiting start from the late message day', async () => {
  const id = 'stale-waiting-start';
  await unit(id);
  await sensors.createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  const alarm = await made(
    id,
    { kind: 'sensor', sensor: 'Alarm', test: 'on' },
    { forAtLeastS: 600, ignoreUnderS: 0 },
    ['start'],
  );
  const day = 20 * 86_400;
  await send([placeless(id, 0, { 'io.alarm': true })], 5);
  await send(
    Array.from({ length: 10 }, (_, i) =>
      placeless(id, day - 600 + i * 60, { 'io.temperature': 5 }),
    ),
    day - 535,
  );
  const froms: Date[] = [];
  const chunk = storedMessages.chunk;
  vi.spyOn(storedMessages, 'chunk').mockImplementation(async (...args) => {
    froms.push(args[1]);
    return chunk.apply(storedMessages, args);
  });
  await send([placeless(id, day + 60, { 'io.temperature': 5 })], day + 65);
  await send([placeless(id, day, { 'io.alarm': true })], day + 70);
  await finish(id, day + 800);
  expect(froms[0]?.getTime()).toBeGreaterThanOrEqual(at(day).getTime());
  const [state] = await db
    .select()
    .from(calcState)
    .where(eq(calcState.name, `interval:alert-${alarm}`));
  const parts = Object.values(
    state?.state as Record<string, { openedAt?: string; pendingSince?: string }>,
  );
  expect(parts.length).toBeGreaterThan(0);
  expect(
    parts.every(
      (part) => Date.parse(part.pendingSince ?? part.openedAt ?? '') >= at(day).getTime(),
    ),
  ).toBe(true);
});

it('recomputes a held late temp start before the next live reading notifies another', async () => {
  const id = 'reduced-242424241';
  await unit(id, { ...TRIP, gapMinutes: 1 });
  await sensors.createSensor(id, {
    name: 'Temperature',
    type: 'custom',
    formula: 'io.temperature',
  });
  const temp = await made(
    id,
    { kind: 'sensor', sensor: 'Temperature', test: 'above', above: 8 },
    undefined,
    ['start', 'end'],
  );
  await send([fixed(id, 0, { 'io.temperature': 14 })], 0);
  await send(
    [
      placeless(id, 22, { 'io.temperature': 11 }),
      placeless(id, 76, { 'io.temperature': 4 }),
      placeless(id, 109, { 'io.temperature': 5 }),
      placeless(id, 152, { 'io.temperature': 13 }),
    ],
    153,
  );
  await send([placeless(id, 178, { 'io.temperature': 10 })], 183);
  await finish(id, 2_000);
  expect(await intervalsOf(id, temp)).toEqual([
    [0, 22],
    [152, 178],
  ]);
  await toldOnce(temp, [
    [0, 22],
    [152, 178],
  ]);
});

it('recomputes a held late alarm before a same-time second batch starts another', async () => {
  const id = 'reduced-686868683';
  await unit(id, { ...TRIP, gapMinutes: 1 });
  await sensors.createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  const alarm = await made(id, { kind: 'sensor', sensor: 'Alarm', test: 'on' }, undefined, [
    'start',
  ]);
  await send([placeless(id, 29, { 'io.alarm': false })], 89);
  await send(
    [placeless(id, 21, { 'io.temperature': 3 }), placeless(id, 126, { 'io.alarm': true })],
    141,
  );
  await send([placeless(id, 136, { 'io.alarm': true })], 141);
  await finish(id, 2_000);
  expect(await intervalsOf(id, alarm)).toEqual([[126, 136]]);
  await toldOnce(alarm, [[126, 136]]);
});

it('leaves a waiting row for the sweep and notifies once', async () => {
  const id = 'over-n-messages';
  await unit(id, { ...TRIP, gapMinutes: 1 });
  await sensors.createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  const alarm = await made(id, { kind: 'sensor', sensor: 'Alarm', test: 'on' }, undefined, [
    'start',
  ]);
  await send([placeless(id, 0, { 'io.alarm': false })], 5);
  await send([placeless(id, 100, { 'io.alarm': false })], 105);
  await send(
    [
      placeless(id, 50, { 'io.alarm': true }),
      placeless(id, 70, { 'io.alarm': true }),
      placeless(id, 90, { 'io.alarm': true }),
    ],
    110,
  );
  const row = (await pendingReplays([id])).get(id);
  expect(row).toBeDefined();
  expect(row?.began).toBeUndefined();
  expect(row?.next).toBeUndefined();
  expect(row?.heard?.next).toBeUndefined();
  await finish(id, 2_000);
  const starts = (await firings(alarm)).filter((f) => f.edge === 'start');
  expect(starts).toHaveLength(1);
  expect(starts[0]?.status).toBe('fired');
  expect(await actionsFor(starts[0]?.id ?? '')).toBe(1);
  expect(await intervalsOf(id, alarm)).toEqual([[50, 90]]);
});

it('feeds a live alarm and trip while a waiting row is unbegun', async () => {
  const id = 'row-holds-unit';
  await unit(id);
  await sensors.createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  const alarm = await made(id, { kind: 'sensor', sensor: 'Alarm', test: 'on' }, undefined, [
    'start',
  ]);
  const trip = await made(id, { kind: 'trip' }, undefined, ['start']);
  await send([fixed(id, 0, { 'io.alarm': false }, 0)], 0);
  await send(
    [fixed(id, -10, { 'io.alarm': true }, 100), placeless(id, -5, { 'io.alarm': true })],
    100,
  );
  const waiting = (await pendingReplays([id])).get(id);
  expect(waiting).toBeDefined();
  expect(waiting?.began).toBeUndefined();
  await send(
    [
      fixed(id, 120, { 'io.alarm': true }, 100),
      fixed(id, 130, { 'io.alarm': true }, 100),
      fixed(id, 140, { 'io.alarm': true }, 100),
    ],
    150,
  );
  const alarmStarts = (await firings(alarm)).filter((f) => f.edge === 'start');
  expect(alarmStarts).toHaveLength(1);
  expect(alarmStarts[0]?.status).toBe('fired');
  expect(await actionsFor(alarmStarts[0]?.id ?? '')).toBe(1);
  const tripStarts = (await firings(trip)).filter((f) => f.edge === 'start');
  expect(tripStarts).toHaveLength(1);
  expect(tripStarts[0]?.status).toBe('fired');
  expect(await actionsFor(tripStarts[0]?.id ?? '')).toBe(1);
});

it('merges an older message into a waiting row before recomputing', async () => {
  const id = 'wait-older-message';
  await unit(id);
  await sensors.createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  const alarm = await made(
    id,
    { kind: 'sensor', sensor: 'Alarm', test: 'on' },
    { ignoreUnderS: 0 },
    ['start', 'end'],
  );
  await send([placeless(id, 1100, { 'io.alarm': false })], 1105);
  await send([placeless(id, 1000, { 'io.alarm': true })], 1200);
  const waiting = (await pendingReplays([id])).get(id);
  expect(waiting?.from).toBe(iso(1000));
  expect(waiting?.began).toBeUndefined();
  await send(
    [placeless(id, 500, { 'io.alarm': true }), placeless(id, 600, { 'io.alarm': false })],
    1300,
  );
  await finish(id, 2_000);
  expect(await intervalsOf(id, alarm)).toEqual([
    [500, 500],
    [1000, 1000],
  ]);
});

it('merges a late fix into a waiting heard-only row before recomputing', async () => {
  const id = 'wait-heard-only-late-fix';
  await unit(id, { ...TRIP, gapMinutes: 1 });
  await sensors.createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  await made(id, { kind: 'sensor', sensor: 'Alarm', test: 'on' }, { ignoreUnderS: 0 }, ['start']);
  const speed = await made(id, { kind: 'speed', test: 'above', above: 90 }, undefined, ['start']);
  await send([fixed(id, 100, { 'io.alarm': false }, 0)], 105);
  await send([placeless(id, 50, { 'io.alarm': true })], 200);
  const waiting = (await pendingReplays([id])).get(id);
  expect(waiting?.heardOnly).toBe(true);
  expect(waiting?.from).toBe(iso(50));
  await send([fixed(id, 60, { 'io.alarm': false }, 100)], 300);
  expect((await pendingReplays([id])).has(id)).toBe(true);
  await runSweeps(at(310));
  await finish(id, 4_000);
  expect((await pendingReplays([id])).has(id)).toBe(false);
  expect(await intervalsOf(id, speed)).toEqual([[60, 60]]);
  const starts = (await firings(speed)).filter((f) => f.edge === 'start');
  expect(starts).toHaveLength(1);
  expect(starts[0]?.status).toBe('fired');
  expect(await actionsFor(starts[0]?.id ?? '')).toBe(1);
});

it('judges a newer batch once and fires its live alarm while a both row waits', async () => {
  const id = 'wait-both-newer-batch';
  await unit(id, { ...TRIP, gapMinutes: 1 });
  await sensors.createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  const alarm = await made(
    id,
    { kind: 'sensor', sensor: 'Alarm', test: 'on' },
    { ignoreUnderS: 0 },
    ['start', 'end'],
  );
  await send([fixed(id, 100, { 'io.alarm': false }, 0)], 105);
  await send([fixed(id, 50, { 'io.alarm': true }, 100)], 200);
  const waiting = (await pendingReplays([id])).get(id);
  expect(waiting).toBeDefined();
  expect(waiting?.heardOnly).toBeFalsy();
  expect(waiting?.from).toBe(iso(50));
  expect(waiting?.began).toBeUndefined();
  const { IntervalEngine } = await import('fleet-telematics-engine');
  const judged = new Map<number, number>();
  const real = IntervalEngine.prototype.process;
  vi.spyOn(IntervalEngine.prototype, 'process').mockImplementation(async function (
    this: unknown,
    batch,
  ) {
    const ctx = (
      this as {
        ctx: {
          profiles: (
            kind: string,
            ids: string[],
          ) => Promise<Map<string, { config?: Record<string, unknown> }>>;
        };
      }
    ).ctx;
    const config = (await ctx.profiles('calculators', [id])).get(id)?.config ?? {};
    const placed = Object.hasOwn(config, 'trip');
    if (placed)
      for (const entry of batch) {
        if (entry.vehicleId !== id) continue;
        for (const message of entry.messages)
          judged.set(
            message.timestamp.getTime(),
            (judged.get(message.timestamp.getTime()) ?? 0) + 1,
          );
      }
    return real.call(this as never, batch);
  });
  await send(
    [fixed(id, 200, { 'io.alarm': true }, 100), fixed(id, 210, { 'io.alarm': true }, 100)],
    300,
  );
  expect((await pendingReplays([id])).has(id)).toBe(true);
  expect(judged.get(at(200).getTime())).toBe(1);
  expect(judged.get(at(210).getTime())).toBe(1);
  await finish(id, 4_000);
  expect((await pendingReplays([id])).has(id)).toBe(false);
  const starts = (await firings(alarm)).filter(
    (f) => f.edge === 'start' && f.at.getTime() === at(200).getTime(),
  );
  expect(starts.length).toBeGreaterThanOrEqual(1);
  expect(starts.length).toBeLessThanOrEqual(2);
  for (const start of starts) {
    expect(start.status).toBe('fired');
    expect(await actionsFor(start.id)).toBe(1);
  }
});

it('notifies an unrelated alert at once while a swept recompute waits', async () => {
  const id = 'unrelated-while-swept';
  await unit(id);
  await sensors.createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  await sensors.createSensor(id, {
    name: 'Temperature',
    type: 'custom',
    formula: 'io.temperature',
  });
  const alarm = await made(
    id,
    { kind: 'sensor', sensor: 'Alarm', test: 'on' },
    { ignoreUnderS: 0 },
    ['start'],
  );
  const temp = await made(
    id,
    { kind: 'sensor', sensor: 'Temperature', test: 'above', above: 8 },
    { ignoreUnderS: 1_800 },
    ['start'],
  );
  await send([placeless(id, 0, { 'io.alarm': true })], 5);
  await send(
    Array.from({ length: 14 }, (_, i) => placeless(id, 60 + i * 60, { 'io.temperature': 5 })),
    845,
  );
  vi.setSystemTime(at(930));
  await runSweeps(at(930));
  expect(await intervalsOf(id, alarm)).toEqual([[0, 0]]);
  await send([placeless(id, 890, { 'io.alarm': true })], 950);
  expect((await pendingReplays([id])).has(id)).toBe(true);
  await send([placeless(id, 1_200, { 'io.temperature': 12 })], 1_205);
  const tempStartsNow = (await firings(temp)).filter((f) => f.edge === 'start');
  expect(tempStartsNow).toHaveLength(1);
  expect(tempStartsNow[0]?.status).toBe('fired');
  expect(await actionsFor(tempStartsNow[0]?.id ?? '')).toBe(1);
  await finish(id, 4_000);
  expect(await intervalsOf(id, alarm)).toEqual([[0, 890]]);
  const tempStarts = (await firings(temp)).filter((f) => f.edge === 'start');
  expect(tempStarts).toHaveLength(1);
  expect(tempStarts[0]?.status).toBe('fired');
  expect(await actionsFor(tempStarts[0]?.id ?? '')).toBe(1);
});

it('keeps one alarm start when a swept recompute waits for the sweep', async () => {
  const id = 'swept-waits-nonfit';
  await unit(id);
  await sensors.createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  const alarm = await made(
    id,
    { kind: 'sensor', sensor: 'Alarm', test: 'on' },
    { ignoreUnderS: 0 },
    ['start'],
  );
  await send([placeless(id, 0, { 'io.alarm': true })], 5);
  await send(
    Array.from({ length: 14 }, (_, i) => placeless(id, 60 + i * 60, { 'io.temperature': 5 })),
    845,
  );
  vi.setSystemTime(at(930));
  await runSweeps(at(930));
  expect(await intervalsOf(id, alarm)).toEqual([[0, 0]]);
  await send([placeless(id, 890, { 'io.alarm': true })], 950);
  await send([placeless(id, 960, { 'io.alarm': true })], 962);
  await send([placeless(id, 1_020, { 'io.alarm': true })], 1_022);
  const startsNow = (await firings(alarm)).filter((f) => f.edge === 'start');
  expect(startsNow).toHaveLength(1);
  expect(startsNow[0]?.status).toBe('fired');
  await finish(id, 4_000);
  expect(await intervalsOf(id, alarm)).toEqual([[0, 1_020]]);
  const starts = (await firings(alarm)).filter((f) => f.edge === 'start');
  expect(starts).toHaveLength(1);
  expect(starts[0]?.status).toBe('fired');
  expect(await actionsFor(starts[0]?.id ?? '')).toBe(1);
});
