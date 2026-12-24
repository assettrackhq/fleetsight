// While what made a recompute give up lasts, a later late position keeps what is stored after the hole.
import { eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';
import { storedFixes } from '../adapters/engine/index.js';
import { db } from '../db/client.js';
import { calcState, vehicle } from '../db/schema.js';
import { runSweeps } from '../jobs/intervals.js';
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
  units,
  whole,
} from './replay.fixture.js';

onAFakeClock();

/// One stored fix of the first day cannot be read for as long as the test says. Each hour is half an
/// hour of driving, ten minutes of standing and a silence. The second day arrives live, after the
/// recompute of a late fix on the first was given up.
it.each([
  ['after the hole, chunks of the whole day', 5000, 48 * 60 - 21.5],
  ['after the hole, small chunks', 50, 48 * 60 - 21.5],
  ['in the hole, before what fails', 5000, 10 * 60 + 5.5],
  ['before the hole', 50, 2 * 60 + 5.5],
])(
  'keeps what is stored after a hole while its cause lasts: a late fix %s',
  async (where, replayChunk, lateMin) => {
    const id = `lasting ${where}`;
    await db.insert(vehicle).values({ id, ident: id, name: id, protocol: 'jt808' });
    const fixes: Fix[] = [];
    let lat = -40;
    for (let i = 0; i < 48 * 60; i++) {
      if (i % 60 >= 40) continue;
      const driving = i % 60 < 30;
      if (driving) lat += 0.005;
      fixes.push({ at: START + i * MIN, lat, speed: driving ? 33 : 0 });
    }
    const [first, second] = [0, 1].map((day) =>
      fixes.filter((fix) => Math.floor((fix.at - START) / DAY) === day),
    ) as [Fix[], Fix[]];
    const late = (min: number): Fix => {
      const at = START + min * MIN;
      return { ...(fixes.findLast((fix) => fix.at < at) as Fix), at };
    };
    await send(id, first, START + DAY);
    await finish(id, START + DAY);

    Object.assign(units, { replayChunk, replayMostFailures: 2 });
    const bad = START + 12 * HOUR + 5 * MIN;
    const { chunk } = storedFixes;
    const broken = vi.spyOn(storedFixes, 'chunk').mockImplementation(async (...args) => {
      const rows = await chunk(...args);
      if (args[0] === id && rows.some((row) => Date.parse(row.timestamp) === bad))
        throw new Error('unreadable');
      return rows;
    });
    await send(id, [late(8 * 60 + 5.5)], START + DAY);
    await finish(id, START + DAY);
    for (let i = 0; i < second.length; i += 40) {
      const hour = second.slice(i, i + 40);
      await send(id, hour, (hour.at(-1) as Fix).at + 1000);
    }
    const secondDay = async () =>
      (await intervalsOf(id)).filter((one) => Date.parse(one.begin) >= START + DAY);
    const openNow = async () =>
      (await db.select().from(calcState).where(eq(calcState.deviceKey, id)))
        .filter((row) => /^interval:(?!connectivity)/.test(row.name))
        .flatMap((row) =>
          Object.values(row.state as Record<string, { openedAt?: string }>).map(
            (part) => `${row.name} ${part.openedAt}`,
          ),
        )
        .sort();
    const now = START + 2 * DAY;
    const [before, open] = [await secondDay(), await openNow()];
    expect(before.filter((one) => one.what === 'trip:').length).toBeGreaterThanOrEqual(23);

    for (let n = 0; n < 2; n++) {
      await send(id, [late(lateMin + n / 10)], now + n * MIN);
      await finish(id, now + n * MIN);
      expect((await secondDay()).map((one) => [one.what, one.begin])).toEqual(
        before.map((one) => [one.what, one.begin]),
      );
      expect(await openNow()).toEqual(open);
    }

    broken.mockRestore();
    await send(id, [late(48 * 60 - 21.2)], now + 2 * MIN);
    await finish(id, now + 2 * MIN);
    await runSweeps(new Date(now + HOUR));
    const live = await intervalsOf(id);
    expect(live.filter((one) => one.what === 'trip:')).toHaveLength(48);
    expect(await whole(id, now + HOUR)).toEqual(live);
    const left = await db.select().from(calcState).where(eq(calcState.deviceKey, id));
    expect(left.filter((row) => row.name.startsWith('replay'))).toEqual([]);
  },
  60_000,
);
