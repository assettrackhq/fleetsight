// The shared half of the seeded stream tests: random streams of fixes, some of which jump, and
// messages without a place, delivered out of order while a recompute runs a small chunk per sweep and
// either thread fails for a while or for good. Once the next ask is served, what is stored equals one
// recompute over the whole history.
import type { AlertBody, IngestPosition } from '@routly/contract';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { db } = await import('../db/client.js');
const { alert, alertFiring, interval, vehicle } = await import('../db/schema.js');
const { limits } = await import('../config/limits.js');
const { ingestBatch } = await import('./ingest/index.js');
const { saveAlert } = await import('./alerts/index.js');
const { createSensor } = await import('./sensors/index.js');
const { pendingReplays, requestReplay, storedFixes, storedMessages } = await import(
  '../adapters/engine/index.js'
);
const { runSweeps } = await import('../jobs/intervals.js');
const { eq } = await import('drizzle-orm');

const START = Date.UTC(2026, 4, 4, 8, 0, 0);
const S = 1_000;
const at = (second: number) => new Date(START + second * S);

const TASK = { kind: 'task', assignee: null, note: '' } as const;

/// How a stream's reads fail: as the seed draws it, once, until the cause is gone, on both threads at
/// once, or wherever one message is among those read.
export const FAILS = ['drawn', 'passing', 'lasting', 'both', 'message'] as const;
export type Fails = (typeof FAILS)[number];
type Fixes = 'steady' | 'jumping';
export type Stream = [number, Fails, Fixes];
export const seedsFrom = (first: number, count: number, fails: Fails, fixes: Fixes = 'steady') =>
  Array.from({ length: count }, (_, i): Stream => [first + i, fails, fixes]);
/// A small deterministic generator, so a failing seed reproduces the same stream.
function seeded(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const pick = <T>(rng: () => number, values: T[]): T =>
  values[Math.min(values.length - 1, Math.floor(rng() * values.length))] as T;

/// How many more reads of each thread fail, and the moment of the message neither can read.
const broken = { placed: 0, heard: 0, message: '' };
const mended = { placed: 0, heard: 0, message: '' };
const units = limits.units as {
  replayChunk: number;
  replayChunksPerSweep: number;
  replayMostFailures: number;
};
const kept = { ...units };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  Object.assign(broken, mended);
  for (const [thread, reads] of [
    ['placed', storedFixes],
    ['heard', storedMessages],
  ] as const)
    for (const name of ['chunk', 'before'] as const) {
      const real = reads[name].bind(reads) as (...args: unknown[]) => Promise<never[]>;
      vi.spyOn(reads, name).mockImplementation(async (...args: unknown[]) => {
        if (broken[thread] > 0) {
          broken[thread] -= 1;
          throw new Error(`${thread} broke`);
        }
        const rows = await real(...args);
        if (rows.some((row: { timestamp: string }) => row.timestamp === broken.message))
          throw new Error('a message broke');
        return rows;
      });
    }
});
afterEach(() => {
  Object.assign(units, kept);
  vi.restoreAllMocks();
  vi.useRealTimers();
});

async function unitWith(id: string, rng: () => number, edges: () => number): Promise<string[]> {
  const trip = {
    gapMinutes: pick(rng, [1, 2, 5]),
    minMovingSeconds: pick(rng, [5, 10, 20]),
    shortestSeconds: pick(rng, [0, 30, 60]),
    stillSeconds: pick(rng, [20, 30, 60]),
  };
  await db.insert(vehicle).values({
    id,
    ident: `ident-${id}`,
    name: id,
    protocol: 'jt808',
    trip,
  });
  await createSensor(id, { name: 'Alarm', type: 'customDigital', formula: 'io.alarm' });
  await createSensor(id, { name: 'Temperature', type: 'custom', formula: 'io.temperature' });
  const triggers: AlertBody['trigger'][] = [
    { kind: 'speed', test: 'above', above: 90 },
    { kind: 'sensor', sensor: 'Alarm', test: 'on' },
    { kind: 'sensor', sensor: 'Temperature', test: 'above', above: 8 },
  ];
  const edgeChoices: AlertBody['edges'][] = [['start', 'end'], ['start'], ['end']];
  const ids: string[] = [];
  for (const trigger of triggers) {
    const saved = await saveAlert(
      {
        name: trigger.kind,
        level: 'high',
        actions: [TASK],
        edges: pick(edges, edgeChoices),
        trigger,
        timing: {
          forAtLeastS: pick(rng, [0, 0, 30, 90]),
          ignoreUnderS: pick(rng, [0, 60, 120, 600]),
        },
        units: { unitIds: [id], groupIds: [] },
      },
      { id: null, name: 'Tester' },
    );
    if (!saved || 'error' in saved) throw new Error(JSON.stringify(saved));
    await db
      .update(alert)
      .set({ createdAt: new Date(0), triggerEditedAt: new Date(0) })
      .where(eq(alert.id, saved.id));
    ids.push(saved.id);
  }
  return ids;
}

function streamOf(id: string, rng: () => number): { positions: IngestPosition[]; last: number } {
  const positions: IngestPosition[] = [];
  let second = 0;
  for (let i = 0; i < 36; i++) {
    if (i > 0) second += pick(rng, [5, 10, 10, 20, 30, 30, 45, 70, 130, 200, 400]);
    const placed = rng() < 0.55;
    const params: Record<string, number | boolean> = {
      'position.valid': true,
      'jt808.status': placed ? 1 : 0,
    };
    if (rng() < 0.6) params['io.alarm'] = rng() < 0.6;
    if (rng() < 0.6) params['io.temperature'] = pick(rng, [3, 5, 9, 12]);
    positions.push({
      ident: id,
      timestamp: at(second).toISOString(),
      receivedAt: at(second).toISOString(),
      'position.latitude': placed ? 59.33 + second * 0.00008 : 0,
      'position.longitude': placed ? 18.06 : 0,
      'position.speed': placed ? pick(rng, [0, 0, 10, 45, 95, 105, 120]) : 0,
      'position.direction': 0,
      'position.altitude': placed ? 20 : 0,
      ...(placed ? {} : { 'position.satellites': 0 }),
      params,
    });
  }
  return { positions, last: second };
}

/// Moves some of the stream's fixes a degree away: one alone is a jump the next fix denies, and two or
/// three in a row are a jump the next confirms. Drawn apart, so a seed's stream is otherwise the same.
function jumping(positions: IngestPosition[], seed: number): IngestPosition[] {
  const rng = seeded(seed ^ 0x9e3779b9);
  let left = 0;
  return positions.map((one) => {
    if (!one['position.latitude']) return one;
    if (left === 0 && rng() < 0.25) left = pick(rng, [1, 1, 2, 3]);
    if (left === 0) return one;
    left -= 1;
    return { ...one, 'position.latitude': one['position.latitude'] + 1 };
  });
}

/// The stream's batches, most in order and some held back past the ones after them.
function batchesOf(positions: IngestPosition[], rng: () => number): IngestPosition[][] {
  const batches: { order: number; batch: IngestPosition[] }[] = [];
  for (let i = 0; i < positions.length; ) {
    const size = 1 + Math.floor(rng() * 4);
    batches.push({
      order: batches.length + (rng() < 0.35 ? pick(rng, [1.5, 3.5, 8.5]) : 0),
      batch: positions.slice(i, i + size),
    });
    i += size;
  }
  return batches.sort((a, b) => a.order - b.order).map((one) => one.batch);
}

export type StoredInterval = {
  type: string;
  begin: number;
  end: number;
  km?: number;
};

async function stored(id: string, names: Map<string, string>): Promise<StoredInterval[]> {
  return (await db.select().from(interval).where(eq(interval.vehicleId, id)))
    .filter((row) => names.has(row.type))
    .map((row) => ({
      type: names.get(row.type) as string,
      begin: (row.begin.getTime() - START) / S,
      end: (row.end.getTime() - START) / S,
      km:
        row.type === 'trip'
          ? Math.round(((row.metrics as { distance?: number }).distance ?? 0) * 1_000) / 1_000
          : undefined,
    }))
    .sort((a, b) => a.type.localeCompare(b.type) || a.begin - b.begin || a.end - b.end);
}

const startsOf = async (id: string) =>
  (await db.select().from(alertFiring).where(eq(alertFiring.vehicleId, id)))
    .filter((row) => row.edge === 'start')
    .map((row) => row.key)
    .sort();

/// Sets the failure the seed drew, for a thread and a number of reads, as the stream's kind has it.
function breakReads(
  fails: Fails,
  thread: 'placed' | 'heard',
  reads: number,
  sent: IngestPosition[],
) {
  if (fails === 'message') broken.message = sent.at(-1)?.timestamp ?? '';
  else if (fails === 'both') Object.assign(broken, { placed: reads, heard: reads });
  else broken[thread] = fails === 'passing' ? 1 : fails === 'lasting' ? 1_000_000 : reads;
}

export type SeededRun = {
  live: StoredInterval[];
  recompute: StoredInterval[];
  told: string[];
  unseenStarts: string[];
};

/// Runs one drawn stream through its batches, asks and whole recompute, returning both results.
/// `onlyBatches` keeps the seed's draw but ingests only those zero-based batches, so a minimal batch
/// set can reproduce a stream's intervals without inventing messages for it.
export async function runStream(
  seed: number,
  fails: Fails,
  fixes: Fixes,
  onlyBatches?: readonly number[],
): Promise<SeededRun> {
  const rng = seeded(seed);
  const id = `threads-${seed}-${fails}-${fixes}`;
  const [speed, alarm, temperature] = await unitWith(id, rng, seeded(seed ^ 0x85ebca6b));
  const names = new Map([
    ['trip', 'trip'],
    [`alert-${speed}`, 'speed'],
    [`alert-${alarm}`, 'alarm'],
    [`alert-${temperature}`, 'temperature'],
  ]);
  const { positions: steady, last } = streamOf(`ident-${id}`, rng);
  const positions = fixes === 'jumping' ? jumping(steady, seed) : steady;
  const waits = async () => (await pendingReplays([id])).has(id);
  Object.assign(units, {
    replayChunk: pick(rng, [2, 3, 5]),
    replayChunksPerSweep: pick(rng, [1, 1, 2, 4]),
    replayMostFailures: pick(rng, [1, 2, 3]),
  });

  const keptBatches = onlyBatches ? new Set(onlyBatches) : undefined;
  let clock = START;
  for (const [index, positionsNow] of batchesOf(positions, rng).entries()) {
    const newest = Math.max(...positionsNow.map((p) => Date.parse(p.timestamp)));
    clock = Math.max(clock + pick(rng, [1, 5, 20]) * S, newest + 2 * S);
    vi.setSystemTime(clock);
    const receivedAt = new Date(clock).toISOString();
    if (!keptBatches || keptBatches.has(index))
      await ingestBatch({
        gateway: 't',
        sentAt: receivedAt,
        positions: positionsNow.map((p) => ({ ...p, receivedAt })),
      });
    for (let n = pick(rng, [0, 1, 1, 2, 5]); n > 0; n--) {
      if (rng() < 0.3)
        breakReads(
          fails,
          pick(rng, ['placed', 'heard'] as const),
          pick(rng, [1, 2, 9]),
          positionsNow,
        );
      clock += S;
      vi.setSystemTime(clock);
      await runSweeps(new Date(clock));
    }
    const causeGone = fails === 'lasting' || fails === 'message' ? 0.1 : 0.5;
    if (rng() < causeGone) Object.assign(broken, mended);
  }

  /// What failed has passed. The recompute under way ends, since an ask it still has to read joins
  /// it, and the next one, for the stream's last moment, fills what was given up.
  Object.assign(broken, mended);
  Object.assign(units, { replayChunksPerSweep: 50 });
  const end = at(last + 7_200);
  vi.setSystemTime(end);
  const served = async (from?: Date) => {
    if (from) await requestReplay(id, from);
    for (let n = 0; n < 40 && (await waits()); n++) await runSweeps(end);
    expect(await waits(), 'the recompute never ended').toBe(false);
    await runSweeps(end);
  };
  await served();
  await served(at(last));
  const live = await stored(id, names);
  const told = await startsOf(id);

  await served(new Date(0));
  const recompute = await stored(id, names);
  const unseenStarts = (await startsOf(id)).filter((key) => !told.includes(key));
  return { live, recompute, told, unseenStarts };
}

/// Holds every stream given to one recompute over its whole history.
export const matchesOneRecompute = (streams: Stream[]) =>
  it.each(streams)(
    'matches a whole recompute after late batches, failures and new asks on both threads (seed %i, %s, %s)',
    async (seed, fails, fixes) => {
      const { live, recompute, unseenStarts } = await runStream(seed, fails, fixes);
      expect(live).toEqual(recompute);
      expect(unseenStarts, 'episodes whose start was never written').toEqual([]);
    },
    30_000,
  );
