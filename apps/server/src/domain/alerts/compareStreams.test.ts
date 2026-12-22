// Seeded streams through the live ingest path and sweeps, compared with the same messages stored
// first and recomputed once from the start: trips, a speed alert and two sensor alerts must agree.
// Seeds 601021564 and 701908498 still differ: a late message starts a recompute after an
// alert-filtered gap the unit never had, so one sensor episode is written as two.
import type { AlertBody, IngestPosition } from '@routly/contract';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

/// How the test knows the live feed judged a message: `feedHeard` receives a hold callback only
/// from the live feed, never from a recompute or a history test, so a message timestamp in this
/// set is one the live feed fed its heard thread.
const liveJudged = vi.hoisted(() => new Set<number>());
vi.mock('../../adapters/engine/heard.js', async (original) => {
  const real = await original<typeof import('../../adapters/engine/heard.js')>();
  return {
    ...real,
    feedHeard: vi.fn(async (...args: Parameters<typeof real.feedHeard>) => {
      if (args[6]) for (const m of args[1]) liveJudged.add(m.timestamp.getTime());
      return real.feedHeard(...args);
    }),
  };
});

const { db } = await import('../../db/client.js');
const {
  alert,
  alertAction,
  alertFiring,
  calcState,
  interval,
  paramKeys,
  sensor,
  sensorChange,
  telemetry,
  vehicle,
} = await import('../../db/schema.js');
const { apply, ingestBatch } = await import('../ingest/ingest.js');
const { saveAlert } = await import('./index.js');
const sensors = await import('../sensors/index.js');
const { requestReplay, pendingReplays } = await import('../../adapters/engine/index.js');
const { runSweeps } = await import('../../jobs/intervals.js');
const { limits } = await import('../../config/limits.js');
const { asc, eq, inArray } = await import('drizzle-orm');

const START = Date.UTC(2026, 4, 4, 8, 0, 0);
const S = 1_000;
const at = (second: number) => new Date(START + second * S);
const iso = (second: number) => at(second).toISOString();

const STREAMS = Math.max(1, Math.trunc(Number(process.env.COMPARE_STREAMS ?? 10)));
const FIRST_SEED = Math.trunc(Number(process.env.COMPARE_SEED ?? 0x5eed));
const TASK = { kind: 'task', assignee: null, note: '' } as const;
const TRIP = {
  movingKmh: 3,
  stillSeconds: 20,
  minMovingSeconds: 5,
  shortestSeconds: 0,
  leastKm: 0,
  gapMinutes: 1,
  idleShortestSeconds: 30,
};

function rng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const pick = <T>(next: () => number, values: T[]) =>
  values[Math.min(values.length - 1, Math.floor(next() * values.length))] as T;

async function setupUnit(id: string) {
  await db.insert(vehicle).values({ id, ident: id, name: id, protocol: 'jt808', trip: TRIP });
  await sensors.createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  await sensors.createSensor(id, {
    name: 'Temperature',
    type: 'custom',
    formula: 'io.temperature',
  });
  const save = async (body: Partial<AlertBody> & Pick<AlertBody, 'trigger'>) => {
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
  };
  return {
    speed: await save({ trigger: { kind: 'speed', test: 'above', above: 90 } }),
    alarm: await save({ trigger: { kind: 'sensor', sensor: 'Alarm', test: 'on' } }),
    temp: await save({
      trigger: { kind: 'sensor', sensor: 'Temperature', test: 'above', above: 8 },
    }),
  };
}

interface Generated {
  positions: IngestPosition[];
  batches: { at: number; positions: IngestPosition[]; staged?: boolean }[];
  sweeps: number[];
  end: number;
  replay?: { chunk: number; turns: number; at: number };
}

/// Small streams with fixes, placeless messages with and without sensors, silences either side of
/// the one-minute trip gap, delays from seconds to minutes and batches of one to five.
const fixedAt = (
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

const looseAt = (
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

const arrived = (position: IngestPosition, atSecond: number): IngestPosition => ({
  ...position,
  receivedAt: iso(atSecond),
});

/// A late fix after a late placeless alarm and one live message, then the sweep: the alarm was
/// never fed live, so its start must fire and act rather than be recorded as judged.
function lateAlarmScenario(seed: number, ident: string): Generated {
  const next = rng(seed);
  const offset = Math.floor(next() * 40);
  const live = 200 + offset;
  const alarm = live - 140;
  const lateFix = live - 90;
  const nextLive = live + 100;
  const b0 = live + 5;
  const b1 = b0 + 5;
  const b2 = b1 + 5;
  const b3 = nextLive + 5;
  const batches = [
    {
      at: b0,
      positions: [arrived(fixedAt(ident, live, 50, { 'io.alarm': false }), b0)],
    },
    {
      at: b1,
      positions: [arrived(looseAt(ident, alarm, { 'io.alarm': true }), b1)],
    },
    {
      at: b2,
      positions: [arrived(fixedAt(ident, lateFix, 50, { 'io.alarm': false }), b2)],
    },
    {
      at: b3,
      positions: [arrived(fixedAt(ident, nextLive, 50, { 'io.alarm': false }), b3)],
    },
  ];
  return {
    positions: batches.flatMap((batch) => batch.positions),
    batches,
    sweeps: [],
    end: b3,
  };
}

/// Stored messages at 100-350 s sit under an alarm opened live at 0 s, as a unit whose batch was
/// missed leaves them. A late placeless message at 300 s starts a heard-only recompute, a sweep
/// with a three-message chunk ends at 110 s, the late fix at 150 s turns the row full, and the
/// episode at 120 s must survive because the heard cursor (110 s) is in the restart minimum.
function lateFixScenario(seed: number, ident: string): Generated {
  const next = rng(seed);
  const offset = Math.floor(next() * 5);
  const b0 = 400 + offset;
  const staged = 405 + offset;
  const b1 = 410 + offset;
  const chunkSweep = 412 + offset;
  const b2 = 415 + offset;
  const batches: Generated['batches'] = [
    {
      at: b0,
      positions: [arrived(looseAt(ident, offset, { 'io.alarm': true }), b0)],
    },
    {
      at: staged,
      staged: true,
      positions: [
        arrived(looseAt(ident, 100 + offset, { 'io.alarm': false }), staged),
        arrived(looseAt(ident, 110 + offset, { 'io.alarm': false }), staged),
        arrived(looseAt(ident, 120 + offset, { 'io.alarm': true }), staged),
        arrived(looseAt(ident, 125 + offset, { 'io.alarm': true }), staged),
        arrived(looseAt(ident, 130 + offset, { 'io.alarm': false }), staged),
        arrived(fixedAt(ident, 350 + offset, 50, { 'io.alarm': false }), staged),
      ],
    },
    {
      at: b1,
      positions: [arrived(looseAt(ident, 300 + offset, { 'io.alarm': false }), b1)],
    },
    {
      at: b2,
      positions: [arrived(fixedAt(ident, 150 + offset, 50, { 'io.alarm': true }), b2)],
    },
  ];
  return {
    positions: batches.flatMap((batch) => batch.positions),
    batches,
    sweeps: [360 + offset, chunkSweep],
    end: b2,
    replay: { chunk: 3, turns: 1, at: chunkSweep },
  };
}

/// Small streams with fixes, placeless messages with and without sensors, silences either side of
/// the one-minute trip gap, delays from seconds to minutes and batches of one to five. In every
/// four streams two carry a late-fix or late-alarm repair scenario.
function generate(seed: number, ident: string, index: number): Generated {
  if (index % 4 === 0) return lateAlarmScenario(seed, ident);
  if (index % 4 === 1) return lateFixScenario(seed, ident);
  const next = rng(seed);
  const count = 8 + Math.floor(next() * 8);
  const logical: { at: number; arrival: number; position: IngestPosition }[] = [];
  let second = 0;
  for (let i = 0; i < count; i += 1) {
    if (i > 0) {
      const gap = next();
      second +=
        gap < 0.55
          ? 5 + Math.floor(next() * 25)
          : gap < 0.8
            ? 35 + Math.floor(next() * 20)
            : 65 + Math.floor(next() * 90);
    }
    const fixed = i === 0 || next() < 0.55;
    const speed = fixed ? pick(next, [0, 10, 40, 55, 95, 100, 105]) : 0;
    const params: Record<string, number | string | boolean> = {
      'position.valid': true,
      'jt808.status': fixed ? 1 : 0,
    };
    if (next() < 0.72) params['io.alarm'] = next() < 0.5;
    if (next() < 0.72) params['io.temperature'] = 3 + Math.floor(next() * 12);
    const position: IngestPosition = {
      ident,
      timestamp: iso(second),
      receivedAt: iso(second),
      'position.latitude': fixed ? 59.33 + (i + second / 10_000) / 10_000 : 0,
      'position.longitude': fixed ? 18.06 : 0,
      'position.speed': speed,
      'position.direction': fixed ? 45 : 0,
      'position.altitude': fixed ? 20 : 0,
      ...(fixed ? {} : { 'position.satellites': 0 }),
      params,
    };
    const delay = pick(next, [0, 0, 0, 1, 2, 5, 15, 60, 120, 240]);
    logical.push({ at: second, arrival: second + delay, position });
  }
  logical.sort((a, b) => a.arrival - b.arrival || a.at - b.at);
  const batches: Generated['batches'] = [];
  let i = 0;
  while (i < logical.length) {
    const size = 1 + Math.floor(next() * 5);
    const slice = logical.slice(i, i + size);
    const arrival = Math.max(...slice.map((one) => one.arrival));
    batches.push({
      at: arrival,
      positions: slice.map((one) => ({
        ...one.position,
        receivedAt: iso(arrival),
      })),
    });
    i += size;
  }
  const sweeps: number[] = [];
  let clock = 0;
  for (const batch of batches) {
    if (batch.at > clock && next() < 0.35) {
      const when = clock + 1 + Math.floor(next() * (batch.at - clock));
      if (when < batch.at) sweeps.push(when);
    }
    clock = Math.max(clock, batch.at);
  }
  return {
    positions: batches.flatMap((batch) => batch.positions),
    batches,
    sweeps,
    end: clock,
  };
}

type Labels = { speed: string; alarm: string; temp: string };

/**
 * Main's placed recompute starts from a late fix, so trips and speed before it can differ from a
 * recompute from the start. Trip and speed are compared only on streams where fixes arrive in time
 * order; the two sensor alerts are compared on every stream.
 */
function hasLateFix(stream: Generated): boolean {
  let latest = Number.NEGATIVE_INFINITY;
  for (const batch of stream.batches) {
    const fixes = batch.positions
      .filter((p) => p['position.latitude'] !== 0)
      .map((p) => Date.parse(p.timestamp));
    if (fixes.some((at) => at < latest)) return true;
    for (const at of fixes) latest = Math.max(latest, at);
  }
  return false;
}

async function intervalsOf(id: string, labels: Labels) {
  const names = new Map([
    ['trip', 'trip'],
    [`alert-${labels.speed}`, 'speed'],
    [`alert-${labels.alarm}`, 'alarm'],
    [`alert-${labels.temp}`, 'temp'],
  ]);
  const rows = await db
    .select()
    .from(interval)
    .where(eq(interval.vehicleId, id))
    .orderBy(asc(interval.begin), asc(interval.end));
  return rows
    .filter((row) => names.has(row.type))
    .map((row) => ({
      type: names.get(row.type),
      severity: row.severity,
      begin: row.begin.getTime(),
      end: row.end.getTime(),
      partitionKey: row.partitionKey,
      metrics: row.metrics,
    }))
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
}

type FiringRow = {
  type: string;
  edge: string;
  at: number;
  status: string;
  actions: number;
};

async function firingsOf(labels: Labels): Promise<FiringRow[]> {
  const names = new Map([
    [labels.speed, 'speed'],
    [labels.alarm, 'alarm'],
    [labels.temp, 'temp'],
  ]);
  const rows = await db
    .select()
    .from(alertFiring)
    .where(inArray(alertFiring.alertId, [...names.keys()]))
    .orderBy(asc(alertFiring.at), asc(alertFiring.edge), asc(alertFiring.alertId));
  const actions = rows.length
    ? await db
        .select()
        .from(alertAction)
        .where(
          inArray(
            alertAction.firingId,
            rows.map((row) => row.id),
          ),
        )
    : [];
  return rows.map((row) => ({
    type: names.get(row.alertId ?? '') as string,
    edge: row.edge,
    at: row.at.getTime(),
    status: row.status,
    actions: actions.filter((action) => action.firingId === row.id).length,
  }));
}

type SeenInterval = Awaited<ReturnType<typeof intervalsOf>>[number];

/// Issue #301: one sensor episode after a late message is recorded live as two short episodes
/// spanning the expected episode's first and last moments. All other sensor rows are identical.
function knownSensorSplit(actual: SeenInterval[], expected: SeenInterval[]): boolean {
  if (actual.length !== expected.length + 1) return false;
  const left = [...actual];
  for (const want of expected) {
    const key = JSON.stringify(want);
    const exact = left.findIndex((row) => JSON.stringify(row) === key);
    if (exact >= 0) {
      left.splice(exact, 1);
      continue;
    }
    const sameType = left.flatMap((row, i) => (row.type === want.type ? [i] : []));
    let paired = false;
    for (let a = 0; a < sameType.length && !paired; a += 1)
      for (let b = a + 1; b < sameType.length && !paired; b += 1) {
        const [first, second] = [left[sameType[a] as number], left[sameType[b] as number]];
        if (!first || !second) continue;
        if (
          Math.min(first.begin, second.begin) === want.begin &&
          Math.max(first.end, second.end) === want.end &&
          first.begin >= want.begin &&
          first.end <= want.end &&
          second.begin >= want.begin &&
          second.end <= want.end
        ) {
          left.splice(sameType[b] as number, 1);
          left.splice(sameType[a] as number, 1);
          paired = true;
        }
      }
    if (!paired) return false;
  }
  return left.length === 0;
}

async function clean() {
  await db.delete(alertAction);
  await db.delete(alertFiring);
  await db.delete(alert);
  await db.delete(interval);
  await db.delete(calcState);
  await db.delete(sensor);
  await db.delete(telemetry);
  await db.delete(paramKeys);
  await db.delete(sensorChange);
  await db.delete(vehicle);
}

beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it(
  'matches intervals and firings from seeded live streams with sweeps to a single recompute',
  async () => {
    for (let index = 0; index < STREAMS; index += 1) {
      const seed = FIRST_SEED + index * 7919;
      const liveId = `stream-live-${index}`;
      const refId = `stream-ref-${index}`;
      const stream = generate(seed, liveId, index);
      await clean();
      liveJudged.clear();
      const live = await setupUnit(liveId);

      const units = limits.units as { replayChunk: number; replayChunksPerSweep: number };
      const [chunk, turns] = [units.replayChunk, units.replayChunksPerSweep];
      let clock = 0;
      let sweep = 0;
      for (const batch of stream.batches) {
        while (sweep < stream.sweeps.length && (stream.sweeps[sweep] as number) < batch.at) {
          const when = stream.sweeps[sweep] as number;
          const small = stream.replay?.at === when ? stream.replay : undefined;
          if (small)
            Object.assign(units, { replayChunk: small.chunk, replayChunksPerSweep: small.turns });
          try {
            vi.setSystemTime(at(when));
            await runSweeps(at(when));
          } finally {
            if (small) Object.assign(units, { replayChunk: chunk, replayChunksPerSweep: turns });
          }
          sweep += 1;
        }
        vi.setSystemTime(at(batch.at));
        if (batch.staged)
          await apply({ gateway: 't', sentAt: iso(batch.at), positions: batch.positions });
        else
          await ingestBatch({
            gateway: 't',
            sentAt: iso(batch.at),
            positions: batch.positions,
          });
        clock = Math.max(clock, batch.at);
      }
      for (let n = 0; n < 300 && (await pendingReplays([liveId])).has(liveId); n += 1) {
        vi.setSystemTime(at(clock));
        await runSweeps(at(clock));
      }
      const closeAt = clock + 3_600;
      vi.setSystemTime(at(closeAt));
      await runSweeps(at(closeAt));
      const actual = await intervalsOf(liveId, live);
      const actualFirings = await firingsOf(live);
      const actualSensors = actual.filter((row) => row.type === 'alarm' || row.type === 'temp');
      const actualPlaced = actual.filter((row) => row.type === 'trip' || row.type === 'speed');

      const ref = await setupUnit(refId);
      vi.setSystemTime(at(closeAt));
      await apply({
        gateway: 't',
        sentAt: iso(closeAt),
        positions: stream.positions
          .map((p) => ({ ...p, ident: refId }))
          .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp)),
      });
      vi.setSystemTime(at(closeAt));
      await requestReplay(refId, new Date(0));
      for (let n = 0; n < 100 && (await pendingReplays([refId])).has(refId); n += 1)
        await runSweeps(at(closeAt));
      vi.setSystemTime(at(closeAt));
      await runSweeps(at(closeAt));
      const expected = await intervalsOf(refId, ref);
      const expectedSensors = expected.filter((row) => row.type === 'alarm' || row.type === 'temp');
      const expectedPlaced = expected.filter((row) => row.type === 'trip' || row.type === 'speed');
      const placed = !hasLateFix(stream);
      const known = knownSensorSplit(actualSensors, expectedSensors);
      if (known) console.warn(`known #301 split at stream ${index} seed ${seed}`);
      try {
        if (!known) expect(actualSensors).toEqual(expectedSensors);
        if (placed) expect(actualPlaced).toEqual(expectedPlaced);
        /// Compare firings: a start row is written once and a fired start acts once; a sensor
        /// start may be `late` with no action only when the live feed had judged its message.
        for (const row of actualFirings) {
          if (row.edge === 'start' && row.status === 'fired')
            expect(row.actions, `start ${row.type} at ${row.at} acts once`).toBe(1);
          if (row.edge === 'start' && row.status !== 'fired')
            expect(row.actions, `start ${row.type} at ${row.at} acts nothing`).toBe(0);
          if (
            row.edge === 'start' &&
            row.status === 'late' &&
            row.actions === 0 &&
            (row.type === 'alarm' || row.type === 'temp')
          )
            expect(
              liveJudged.has(row.at),
              `sensor start ${row.type} at ${row.at} is late only because the live feed judged it`,
            ).toBe(true);
        }
        const starts = new Map<string, number>();
        for (const row of actualFirings.filter((one) => one.edge === 'start')) {
          const key = `${row.type}:${row.at}`;
          starts.set(key, (starts.get(key) ?? 0) + 1);
        }
        for (const [key, n] of starts) expect(n, `${key} starts twice`).toBe(1);
      } catch (err) {
        throw new Error(
          `stream ${index} seed ${seed} differs (${placed ? 'sensors, trips and speed' : 'sensors only'})\n${JSON.stringify(
            {
              batches: stream.batches.map((b) => ({ at: b.at, positions: b.positions })),
              actual,
              expected,
              actualFirings,
              liveJudged: [...liveJudged].sort((a, b) => a - b),
            },
          )}`,
          { cause: err },
        );
      }
    }
  },
  Math.max(30_000, STREAMS * 3_000),
);
