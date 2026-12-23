// A seeded random stream with late positions: what the live feed and its recomputes write for trips
// and a speed alert equals what one recompute over the whole history writes.
import type { IngestPosition } from '@routly/contract';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { db } = await import('../db/client.js');
const { alert, interval, vehicle } = await import('../db/schema.js');
const { ingestBatch } = await import('./ingest/ingest.js');
const { saveAlert } = await import('./alerts/index.js');
const { pendingReplays, requestReplay, runReplays } = await import('../adapters/engine/index.js');
const { runSweeps } = await import('../jobs/intervals.js');
const { eq } = await import('drizzle-orm');

const START = Date.UTC(2026, 4, 4, 8, 0, 0);
const S = 1_000;
const at = (second: number) => new Date(START + second * S);

const TASK = { kind: 'task', assignee: null, note: '' } as const;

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

beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));
afterEach(() => vi.useRealTimers());

async function finish(id: string, now: Date) {
  for (let n = 0; n < 20; n++) {
    await runReplays(now);
    if (!(await pendingReplays([id])).has(id)) return;
  }
  throw new Error('the recompute never ended');
}

it.each([1, 7, 42, 301])(
  'matches a whole-history recompute over a random stream with late positions (seed %i)',
  async (seed) => {
    const rng = seeded(seed);
    const id = `stream-${seed}`;
    await db.insert(vehicle).values({ id, ident: id, name: id, protocol: 'jt808' });
    await db
      .update(vehicle)
      .set({
        trip: {
          gapMinutes: pick(rng, [1, 2, 5]),
          minMovingSeconds: pick(rng, [5, 10, 20]),
          shortestSeconds: pick(rng, [20, 45, 60]),
          stillSeconds: pick(rng, [30, 60, 120]),
        },
      })
      .where(eq(vehicle.id, id));
    const saved = await saveAlert(
      {
        name: `Stream ${seed}`,
        level: 'high',
        actions: [TASK],
        edges: ['start', 'end'],
        trigger: { kind: 'speed', test: 'above', above: 90 },
        timing: { forAtLeastS: pick(rng, [0, 30]), ignoreUnderS: pick(rng, [0, 60, 120]) },
        units: { unitIds: [id], groupIds: [] },
      },
      { id: null, name: 'Tester' },
    );
    if (!saved || 'error' in saved) throw new Error(JSON.stringify(saved));
    await db
      .update(alert)
      .set({ createdAt: new Date(0), triggerEditedAt: new Date(0) })
      .where(eq(alert.id, saved.id));

    const positions: IngestPosition[] = [];
    /// Six fixes 30 s apart over the trigger keep one speed alert for every seed; the rest of the
    /// stream is drawn at random, so late positions land among both trips and alert episodes.
    let second = 0;
    for (let i = 0; i < 18; i++) {
      if (i > 0) second += i < 6 ? 30 : pick(rng, [5, 10, 20, 30, 40, 60, 90, 120]);
      positions.push({
        ident: id,
        timestamp: at(second).toISOString(),
        receivedAt: at(second).toISOString(),
        'position.latitude': 59.33 + second * 0.00008,
        'position.longitude': 18.06,
        'position.speed': i < 6 ? 120 : pick(rng, [0, 5, 10, 45, 55, 95, 105]),
        'position.direction': 0,
        'position.altitude': 20,
        params: { 'position.valid': true, 'jt808.status': 1 },
      });
    }
    const batches: IngestPosition[][] = [];
    for (let i = 0; i < positions.length; i += 3) batches.push(positions.slice(i, i + 3));
    const order = batches.map((_, i) => i);
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [order[i], order[j]] = [order[j] as number, order[i] as number];
    }
    if (order.every((v, i) => i === 0 || v > (order[i - 1] as number)))
      [order[0], order[1]] = [order[1] as number, order[0] as number];

    let clock = 0;
    for (const index of order) {
      const batch = batches[index] as IngestPosition[];
      const newest = Math.max(...batch.map((p) => Date.parse(p.timestamp)));
      clock = Math.max(clock + 10_000, newest + 5_000);
      vi.setSystemTime(clock);
      await ingestBatch({ gateway: 't', sentAt: new Date().toISOString(), positions: batch });
    }
    const end = at(second + 3_600);
    await finish(id, end);
    await runSweeps(end);

    const read = async () =>
      (await db.select().from(interval).where(eq(interval.vehicleId, id)))
        .filter((row) => row.type === 'trip' || row.type === `alert-${saved.id}`)
        .sort(
          (a, b) =>
            a.type.localeCompare(b.type) ||
            a.begin.getTime() - b.begin.getTime() ||
            a.end.getTime() - b.end.getTime(),
        )
        .map((row) => ({
          type: row.type,
          begin: row.begin.getTime() - START,
          end: row.end.getTime() - START,
          km:
            row.type === 'trip'
              ? Math.round(((row.metrics as { distance?: number }).distance ?? 0) * 1000) / 1000
              : undefined,
        }));
    const live = await read();
    expect(live.some((row) => row.type === 'trip')).toBe(true);
    expect(live.some((row) => row.type === `alert-${saved.id}`)).toBe(true);

    await requestReplay(id, new Date(0));
    await finish(id, end);
    await runSweeps(end);
    expect(await read()).toEqual(live);
  },
);
