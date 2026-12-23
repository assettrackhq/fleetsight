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

it.each([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16])(
  'matches a whole-history recompute over a random stream with late positions (seed %i)',
  async (seed) => {
    const rng = seeded(seed);
    const id = `stream-${seed}`;
    /// The trip and the alert are picked so a late middle batch can sit across a silence wider
    /// than the trip's still time: the gap in minutes is room for the bridge below, the alert's
    /// ignore-under window stays inside twice that gap, and a one-minute gap takes the still time
    /// the bridge has room for.
    const gapMinutes = pick(rng, [1, 2, 5]);
    const stillSeconds = gapMinutes === 1 ? 30 : pick(rng, [30, 60]);
    const ignoreUnderS =
      gapMinutes === 1 ? 60 : gapMinutes === 2 ? pick(rng, [60, 120]) : pick(rng, [60, 120, 300]);
    const forAtLeastS = pick(rng, [0, 30, 60]);
    await db.insert(vehicle).values({ id, ident: id, name: id, protocol: 'jt808' });
    await db
      .update(vehicle)
      .set({
        trip: {
          gapMinutes,
          minMovingSeconds: pick(rng, [5, 10, 20]),
          shortestSeconds: pick(rng, [30, 60, 150]),
          stillSeconds,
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
        timing: { forAtLeastS, ignoreUnderS },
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
    const push = (second: number, speed: number) =>
      positions.push({
        ident: id,
        timestamp: at(second).toISOString(),
        receivedAt: at(second).toISOString(),
        'position.latitude': 59.33 + second * 0.00008,
        'position.longitude': 18.06,
        'position.speed': speed,
        'position.direction': 0,
        'position.altitude': 20,
        params: { 'position.valid': true, 'jt808.status': 1 },
      });
    /// Three batches of speeding fixes: an anchor at 0..10 s, a bridge at `b..b+10`, and an end at
    /// `c..c+10`, with `c` more than a gap after the anchor so the live feed closes what the anchor
    /// opened, but `b` within a gap of both so a whole recompute joins all three into one episode.
    /// `b` is further than the still time past the anchor, so a recompute of a fix at `b` that does
    /// not walk back over the kept chain never sees the anchor. The bridge batch is delivered last,
    /// after the anchor and the end, so its positions are late; the batches after it are random.
    const [b, c] = gapMinutes === 1 ? [45, 90] : gapMinutes === 2 ? [90, 190] : [150, 330];
    for (const start of [0, b, c]) for (const step of [0, 5, 10]) push(start + step, 120);

    /// Six fixes 30 s apart over the trigger keep one speed alert for every seed; the rest of the
    /// stream is drawn at random, so late positions land among both trips and alert episodes.
    let second = c + pick(rng, [15, 40, 90]);
    for (let i = 0; i < 21; i++) {
      if (i > 0) second += i < 6 ? 30 : pick(rng, [5, 10, 20, 40, 60, 90, 120, 180, 240, 300]);
      push(second, i < 6 ? 120 : pick(rng, [0, 10, 45, 55, 95, 105, 120]));
    }
    const batches: IngestPosition[][] = [];
    for (let i = 0; i < positions.length; i += 3) batches.push(positions.slice(i, i + 3));
    const rest = batches.map((_, i) => i).filter((i) => i >= 3);
    for (let i = rest.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [rest[i], rest[j]] = [rest[j] as number, rest[i] as number];
    }
    if (rest.every((v, i) => i === 0 || v > (rest[i - 1] as number)))
      [rest[0], rest[1]] = [rest[1] as number, rest[0] as number];
    /// Anchor, end, bridge: the bridge arrives last, after both fixes it bridges.
    const order = [0, 2, 1, ...rest];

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
