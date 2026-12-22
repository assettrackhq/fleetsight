// Seeded streams through the live ingest path and sweeps, compared with the same messages stored
// first and recomputed once from the start: trips, a speed alert and two sensor alerts must agree.
// Seeds 601021564 and 701908498 still differ: a late message starts a recompute after an
// alert-filtered gap the unit never had, so one sensor episode is written as two.
import type { AlertBody, IngestPosition } from '@routly/contract';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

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
const { asc, eq } = await import('drizzle-orm');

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
  batches: { at: number; positions: IngestPosition[] }[];
  sweeps: number[];
  end: number;
}

/// Small streams with fixes, placeless messages with and without sensors, silences either side of
/// the one-minute trip gap, delays from seconds to minutes and batches of one to five.
function generate(seed: number, ident: string): Generated {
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
  'matches intervals from seeded live streams with sweeps to a single recompute',
  async () => {
    for (let index = 0; index < STREAMS; index += 1) {
      const seed = FIRST_SEED + index * 7919;
      const liveId = `stream-live-${index}`;
      const refId = `stream-ref-${index}`;
      const stream = generate(seed, liveId);
      await clean();
      const live = await setupUnit(liveId);

      let clock = 0;
      let sweep = 0;
      for (const batch of stream.batches) {
        while (sweep < stream.sweeps.length && (stream.sweeps[sweep] as number) < batch.at) {
          const when = stream.sweeps[sweep] as number;
          vi.setSystemTime(at(when));
          await runSweeps(at(when));
          sweep += 1;
        }
        vi.setSystemTime(at(batch.at));
        await ingestBatch({
          gateway: 't',
          sentAt: iso(batch.at),
          positions: batch.positions,
        });
        clock = Math.max(clock, batch.at);
      }
      for (let n = 0; n < 30 && (await pendingReplays([liveId])).has(liveId); n += 1) {
        vi.setSystemTime(at(clock));
        await runSweeps(at(clock));
      }
      const closeAt = clock + 3_600;
      vi.setSystemTime(at(closeAt));
      await runSweeps(at(closeAt));
      const actual = await intervalsOf(liveId, live);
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
      for (let n = 0; n < 30 && (await pendingReplays([refId])).has(refId); n += 1)
        await runSweeps(at(closeAt));
      vi.setSystemTime(at(closeAt));
      await runSweeps(at(closeAt));
      const expected = await intervalsOf(refId, ref);
      const expectedSensors = expected.filter((row) => row.type === 'alarm' || row.type === 'temp');
      const expectedPlaced = expected.filter((row) => row.type === 'trip' || row.type === 'speed');
      const placed = !hasLateFix(stream);
      try {
        expect(actualSensors).toEqual(expectedSensors);
        if (placed) expect(actualPlaced).toEqual(expectedPlaced);
      } catch (err) {
        throw new Error(
          `stream ${index} seed ${seed} differs (${placed ? 'sensors, trips and speed' : 'sensors only'})\n${JSON.stringify(
            {
              batches: stream.batches.map((b) => ({ at: b.at, positions: b.positions })),
              actual,
              expected,
            },
          )}`,
          { cause: err },
        );
      }
    }
  },
  Math.max(30_000, STREAMS * 3_000),
);
