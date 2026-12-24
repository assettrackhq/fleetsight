// A recompute that was given up leaves a hole, which the next late position fills in.
import { eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';
import {
  pendingReplays,
  requestReplay,
  runReplays,
  storedFixes,
} from '../adapters/engine/index.js';
import { db } from '../db/client.js';
import { calcState, vehicle } from '../db/schema.js';
import { runSweeps } from '../jobs/intervals.js';
import {
  type Fix,
  finish,
  HOUR,
  intervalsOf,
  MIN,
  onAFakeClock,
  START,
  send,
  units,
  whole,
} from './replay.fixture.js';

onAFakeClock();

/// Half an hour of driving and half of standing by turns, for a day. Nothing is open across a stand,
/// so the recompute of the last position alone would start long after the hole.
it.each(['its first chunk', 'a later chunk', 'the search for its start'])(
  'fills the hole of a recompute given up at %s with the next late position',
  async (where) => {
    const id = `given-up at ${where}`;
    await db.insert(vehicle).values({ id, ident: id, name: id, protocol: 'jt808' });
    const fixes: Fix[] = [];
    let lat = -20;
    for (let i = 0; i < 1440; i++) {
      const driving = i % 60 < 30;
      if (driving) lat += 0.005;
      fixes.push({ at: START + i * MIN, lat, speed: driving ? 33 : 0 });
    }
    const newest = fixes.at(-1) as Fix;
    const clock = newest.at + 5_000;
    await send(id, fixes, clock);
    await finish(id, clock);
    const tripsOf = async () =>
      (await intervalsOf(id)).filter((one) => one.what === 'trip:').length;
    expect(await tripsOf()).toBe(24);

    Object.assign(units, { replayChunk: 100, replayMostFailures: 1 });
    const planning = where === 'the search for its start';
    const from = START + (where === 'a later chunk' ? 12 : 0) * HOUR;
    const { chunk, before } = storedFixes;
    const broken = [
      vi.spyOn(storedFixes, 'chunk').mockImplementation(async (...args) => {
        if (args[0] === id && args[3] > 1 && args[1].getTime() >= from) throw new Error('gone');
        return chunk(...args);
      }),
      vi.spyOn(storedFixes, 'before').mockImplementation(async (...args) => {
        if (args[0] === id && planning) throw new Error('gone');
        return before(...args);
      }),
    ];
    await send(id, [{ ...(fixes[500] as Fix), at: START + 500 * MIN + 30_000 }], clock);
    await finish(id, clock);
    for (const spy of broken) spy.mockRestore();
    if (!planning) expect(await tripsOf()).toBeLessThan(24);

    await send(id, [{ ...newest, at: newest.at - 30_000 }], clock + 5_000);
    await finish(id, clock + 5_000);
    const now = newest.at + HOUR;
    await runSweeps(new Date(now));
    const live = await intervalsOf(id);
    expect(await tripsOf()).toBe(24);
    expect(await whole(id, now)).toEqual(live);
    const left = await db.select().from(calcState).where(eq(calcState.deviceKey, id));
    expect(left.map((row) => row.name).filter((name) => name.startsWith('replay'))).toEqual([]);
  },
  30_000,
);

/// A whole recompute given up reaches its hole back to the oldest fix. Both proving that the hole
/// can be passed and filling it are chunked: no late position reads that whole stretch in one turn.
it('bounds every turn around a hole after a whole recompute is given up', async () => {
  const id = 'bounded-hole';
  await db.insert(vehicle).values({ id, ident: id, name: id, protocol: 'jt808' });
  const fixes: Fix[] = [];
  let lat = -30;
  for (let i = 0; i < 120; i++) {
    const driving = i % 60 < 30;
    if (driving) lat += 0.005;
    fixes.push({ at: START + i * MIN, lat, speed: driving ? 33 : 0 });
  }
  const newest = fixes.at(-1) as Fix;
  await send(id, fixes, newest.at + 5_000);
  await finish(id, newest.at + 5_000);

  Object.assign(units, { replayChunk: 5, replayChunksPerSweep: 1, replayMostFailures: 1 });
  const bad = (fixes[70] as Fix).at;
  const { chunk } = storedFixes;
  let reads = 0;
  let fail = true;
  vi.spyOn(storedFixes, 'chunk').mockImplementation(async (...args) => {
    const rows = await chunk(...args);
    if (args[0] === id && args[3] > 1) reads += 1;
    if (fail && args[0] === id && rows.some((row) => Date.parse(row.timestamp) === bad))
      throw new Error('unreadable');
    return rows;
  });
  const late = (minute: number): Fix => {
    const at = START + minute * MIN;
    return { ...(fixes.findLast((fix) => fix.at < at) as Fix), at };
  };
  await send(id, [late(10.5)], newest.at + 10_000);
  await finish(id, newest.at + 10_000);
  await requestReplay(id, new Date(0));
  await finish(id, newest.at + 15_000);
  const before = await intervalsOf(id);

  await send(id, [late(110.5)], newest.at + 20_000);
  reads = 0;
  await runReplays(new Date(newest.at + 20_000));
  expect(reads).toBeLessThanOrEqual(2);
  await finish(id, newest.at + 20_000);
  expect(await intervalsOf(id)).toEqual(before);

  fail = false;
  await send(id, [late(115.5)], newest.at + 25_000);
  for (let n = 0; (await pendingReplays([id])).has(id); n += 1) {
    expect(n).toBeLessThan(100);
    reads = 0;
    await runReplays(new Date(newest.at + 25_000));
    expect(reads).toBeGreaterThan(0);
    expect(reads).toBeLessThanOrEqual(2);
  }
  const now = newest.at + HOUR;
  await runSweeps(new Date(now));
  const live = await intervalsOf(id);
  expect(live.filter((one) => one.what === 'trip:')).toHaveLength(2);
  expect(await whole(id, now)).toEqual(live);
}, 30_000);

/// The first two candidates of this interrupted recompute fail. Their two chunks are the whole
/// turn, not one more failure: the next turn must let the third candidate prove recovery.
it('defers the failed candidates before the last one can recover the hole', async () => {
  const id = 'bounded-candidates';
  await db.insert(vehicle).values({ id, ident: id, name: id, protocol: 'jt808' });
  const fixes = [0, 10, 20, 30].map((minutes) => ({
    at: START + minutes * MIN,
    lat: 10,
    speed: 0,
  }));
  await send(id, fixes, START + HOUR);
  await db.insert(calcState).values([
    {
      deviceKey: id,
      name: 'replay-hole',
      state: {
        from: new Date(START).toISOString(),
        to: new Date(START + 20 * MIN).toISOString(),
      },
    },
    {
      deviceKey: id,
      name: 'replay',
      state: {
        from: new Date(START + 10 * MIN).toISOString(),
        ask: 'three-candidates',
        began: new Date(START + 10 * MIN).toISOString(),
        cuts: { from: new Date(START + 20 * MIN).toISOString(), open: {} },
      },
    },
  ]);
  Object.assign(units, { replayChunk: 100, replayChunksPerSweep: 1, replayMostFailures: 1 });
  const { chunk } = storedFixes;
  let reads = 0;
  vi.spyOn(storedFixes, 'chunk').mockImplementation(async (...args) => {
    if (args[0] === id && args[3] > 1) {
      reads += 1;
      if (reads <= 2) throw new Error('unreadable');
    }
    return chunk(...args);
  });
  await requestReplay(id, new Date(START + 10 * MIN));
  await runReplays(new Date(START + HOUR));
  expect(reads).toBe(2);
  const deferred = (await pendingReplays([id])).get(id);
  expect(deferred?.failures ?? 0).toBe(0);
  expect(deferred?.holeStart).toBeUndefined();

  await runReplays(new Date(START + HOUR));
  expect((await pendingReplays([id])).get(id)?.holeStart).toBe(
    new Date(START + 20 * MIN).toISOString(),
  );
  await finish(id, START + HOUR);
  expect((await pendingReplays([id])).get(id)).toBeUndefined();
  expect(await whole(id, START + HOUR)).toEqual(await intervalsOf(id));
});

/// Twelve hourly trips, the third uploaded late, while a recompute goes around a hole after it.
it('fills a hole with a trip that came late from before it', async () => {
  const id = 'late-before-hole';
  await db.insert(vehicle).values({ id, ident: id, name: id, protocol: 'jt808' });
  const fixes: Fix[] = [];
  let lat = -20;
  for (let i = 0; i < 12 * 60; i++) {
    if (i % 60 >= 40) continue;
    const driving = i % 60 < 30;
    if (driving) lat += 0.005;
    fixes.push({ at: START + i * MIN, lat, speed: driving ? 33 : 0 });
  }
  const missing = ({ at }: Fix) => Math.floor((at - START) / HOUR) === 2;
  const late = (minute: number): Fix => {
    const at = START + minute * MIN;
    return { ...(fixes.findLast((fix) => fix.at < at) as Fix), at };
  };
  const clock = START + 12 * HOUR;
  await send(
    id,
    fixes.filter((fix) => !missing(fix)),
    clock,
  );
  await finish(id, clock);

  Object.assign(units, { replayChunk: 20, replayMostFailures: 1 });
  const bad = START + 305 * MIN;
  const { chunk } = storedFixes;
  const broken = vi.spyOn(storedFixes, 'chunk').mockImplementation(async (...args) => {
    const rows = await chunk(...args);
    if (args[0] === id && rows.some((row) => Date.parse(row.timestamp) === bad))
      throw new Error('unreadable');
    return rows;
  });
  await send(id, [late(245.5)], clock + MIN);
  await finish(id, clock + MIN);
  await send(id, [late(425.5)], clock + 2 * MIN);
  Object.assign(units, { replayChunksPerSweep: 1 });
  for (let n = 0; n < 20 && !(await pendingReplays([id])).get(id)?.next; n++)
    await runReplays(new Date(clock + 2 * MIN));
  expect((await pendingReplays([id])).get(id)?.cuts).toBeDefined();
  await send(id, fixes.filter(missing), clock + 3 * MIN);
  Object.assign(units, { replayChunksPerSweep: 100 });
  await finish(id, clock + 3 * MIN);

  broken.mockRestore();
  await send(id, [late(665.5)], clock + 4 * MIN);
  await finish(id, clock + 4 * MIN);
  const now = clock + HOUR;
  await runSweeps(new Date(now));
  const live = await intervalsOf(id);
  expect(live.filter((one) => one.what === 'trip:')).toHaveLength(12);
  expect(await whole(id, now)).toEqual(live);
}, 30_000);
