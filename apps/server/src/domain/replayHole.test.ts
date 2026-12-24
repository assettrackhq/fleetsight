// A recompute that was given up leaves a hole, which the next late position fills in.
import { eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';
import { storedFixes } from '../adapters/engine/index.js';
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
