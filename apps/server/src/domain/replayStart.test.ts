// Where the recompute of a late position starts: at the oldest episode the position can change,
// with the result a whole-history recompute gives.
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';
import { pendingReplays, runReplays } from '../adapters/engine/index.js';
import { db } from '../db/client.js';
import { alert, vehicle } from '../db/schema.js';
import { runSweeps } from '../jobs/intervals.js';
import { saveAlert } from './alerts/index.js';
import {
  DAY,
  type Fix,
  finish,
  HOUR,
  intervalsOf,
  MIN,
  onAFakeClock,
  START,
  send,
  startsOf,
  units,
  whole,
  zone,
} from './replay.fixture.js';

onAFakeClock();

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

/// Drives, short stops, idling, parking, jumps and a few silences, north and south past three zones.
function stream(rng: () => number, count: number): Fix[] {
  const fixes: Fix[] = [];
  let [at, lat, way] = [START, 59.3, 1];
  while (fixes.length < count) {
    const kind = Math.floor(rng() * 5);
    const step = [10, 20, 30, 60][Math.floor(rng() * 4)] as number;
    const length = 2 + Math.floor(rng() * 25);
    if (rng() < 0.2) at += 20 * MIN;
    if (rng() < 0.5) way = -way;
    for (let i = 0; i < length; i++) {
      at += step * 1000;
      const speed = kind < 2 ? 30 + Math.floor(rng() * 90) : rng() < 0.1 ? 6 : 0;
      if (kind < 2) lat += (way * speed * step) / 3600 / 111.2;
      const jumped = rng() < 0.02;
      const wander = kind < 2 ? 0 : (rng() - 0.5) * 0.0004;
      fixes.push({ at, lat: lat + wander + (jumped ? 3 : 0), speed, on: kind !== 4 });
    }
  }
  return fixes;
}

it.each([1, 2, 3, 4, 5, 6])(
  'leaves every interval as a whole recompute does, over trips, zones and alerts (seed %i)',
  async (seed) => {
    const rng = seeded(seed);
    const id = `mixed-${seed}`;
    await db.insert(vehicle).values({ id, ident: id, name: id, protocol: 'jt808' });
    const zones = await Promise.all(
      [59.3, 59.31, 59.33].map((lat, i) => zone(`Zone ${seed} ${i}`, lat, 300 + i * 400)),
    );
    for (const [i, trigger] of [
      { kind: 'speed', test: 'above', above: 80 },
      { kind: 'stopped' },
      { kind: 'zone', zoneIds: zones.slice(0, 2), groupIds: [], inside: false },
    ].entries()) {
      const saved = await saveAlert(
        {
          name: `Mixed ${seed} ${i}`,
          level: 'high',
          actions: [{ kind: 'task', assignee: null, note: '' }],
          edges: ['start', 'end'],
          trigger,
          timing: { forAtLeastS: i * 60, ignoreUnderS: 120 },
          units: { unitIds: [id], groupIds: [] },
        },
        { id: null, name: 'Tester' },
      );
      if (!saved || 'error' in saved) throw new Error(JSON.stringify(saved));
      await db
        .update(alert)
        .set({ createdAt: new Date(0) })
        .where(eq(alert.id, saved.id));
    }
    Object.assign(units, { replayChunk: 25, replayLookBack: 100, replayChunksPerSweep: 1 });

    const fixes = stream(rng, 250);
    let late: Fix[] = [];
    let clock = START;
    const starts = await startsOf(id, async () => {
      for (let i = 0; i < fixes.length; i += 10) {
        const batch = fixes.slice(i, i + 10);
        const held = batch.filter(() => rng() < 0.15);
        clock = (batch.at(-1) as Fix).at + 5_000;
        await send(
          id,
          batch.filter((fix) => !held.includes(fix)),
          clock,
        );
        late.push(...held);
        if (rng() < 0.3 && late.length > 0) {
          await send(id, late, clock + 1_000);
          late = [];
          /// Or one chunk, so a later late batch finds the recompute part way.
          if (rng() < 0.5) await finish(id, clock + 2_000);
          else await runReplays(new Date(clock + 2_000));
        }
      }
      if (late.length > 0) await send(id, late, clock + 1_000);
      await finish(id, clock + 2_000);
    });
    /// Not every one from the first fix: the comparison below is of recomputes that began part way.
    expect(Math.max(...starts)).toBeGreaterThan((fixes[0] as Fix).at);
    const now = clock + DAY;
    await runSweeps(new Date(now));
    const live = await intervalsOf(id);
    expect(live.length).toBeGreaterThan(20);
    expect(await whole(id, now)).toEqual(live);
  },
  30_000,
);

/// The visit is open from the first fix, so the recompute of minute 250 reads from there and writes
/// the visit from there, but trips only from minute 250. The drive lands between the two.
it('takes in a late drive that lands between where a recompute reads and where it writes', async () => {
  const id = 'part-way';
  await zone('Yard', 20, 50_000);
  await db.insert(vehicle).values({ id, ident: id, name: id, protocol: 'jt808' });
  const fixes: Fix[] = [];
  let lat = 20;
  for (let i = 0; i < 300; i++) {
    const driving = i >= 100 && i < 112;
    if (driving) lat += 0.005;
    fixes.push({ at: START + i * MIN, lat, speed: driving ? 33 : 0 });
  }
  const drive = fixes.slice(100, 112);
  const lone = fixes[250] as Fix;
  const end = (fixes.at(-1) as Fix).at;
  Object.assign(units, { replayChunk: 32, replayChunksPerSweep: 1 });
  await send(
    id,
    fixes.filter((fix) => fix !== lone && !drive.includes(fix)),
    end + 5_000,
  );
  await finish(id, end + 5_000);
  await send(id, [lone], end + 10_000);
  /// The new zone has the units of the tests before recomputed too, and a sweep takes one chunk.
  let row = (await pendingReplays([id])).get(id);
  while (row && !row.next) {
    await runReplays(new Date(end + 10_000));
    row = (await pendingReplays([id])).get(id);
  }
  expect(Date.parse(row?.next ?? '')).toBeLessThan((drive[0] as Fix).at);
  expect(Date.parse(row?.cuts?.from ?? '')).toBeGreaterThan((drive.at(-1) as Fix).at);

  await send(id, drive, end + 15_000);
  await finish(id, end + 15_000);
  const now = end + HOUR;
  await runSweeps(new Date(now));
  const live = await intervalsOf(id);
  expect(live.filter((one) => one.what === 'trip:')).toHaveLength(1);
  expect(await whole(id, now)).toEqual(live);
}, 30_000);
