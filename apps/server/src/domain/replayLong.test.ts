// How far back the recompute of a late position reads when the stream before it is long or never
// settles.
import { IntervalEngine } from 'fleet-telematics-engine';
import { expect, it, vi } from 'vitest';
import { planStart, tripSettingsOf } from '../adapters/engine/index.js';
import { db } from '../db/client.js';
import { vehicle } from '../db/schema.js';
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
  startsOf,
  units,
  whole,
  zone,
} from './replay.fixture.js';

onAFakeClock();

/// Ten metres outside a zone the engine holds a unit in it only if it was in before, so no fix tells.
it('lets the rest of the server run while it looks for a start no fix settles', async () => {
  const id = 'beside';
  await zone('Beside', 10, 500);
  await db.insert(vehicle).values({ id, ident: id, name: id, protocol: 'jt808' });
  const lat = 10 + 510 / 111_195;
  const fixes = Array.from({ length: 6000 }, (_, i) => ({ at: START + i * 1000, lat, speed: 0 }));
  const newest = fixes.at(-1) as Fix;
  await send(id, fixes, newest.at + 5_000);
  Object.assign(units, { replayLookBack: 5000 });

  const process = vi.spyOn(IntervalEngine.prototype, 'process');
  let [longest, last, over] = [0, performance.now(), false];
  const beat = () => {
    longest = Math.max(longest, performance.now() - last);
    last = performance.now();
    if (!over) setImmediate(beat);
  };
  setImmediate(beat);
  const settings = tripSettingsOf({ trip: {} });
  const plan = await planStart(
    { id, ident: id, settings },
    new Date(newest.at),
    new Date(START),
    undefined,
  );
  over = true;
  longest = Math.max(longest, performance.now() - last);
  expect(plan.start.getTime()).toBe(START);
  expect(process.mock.calls.length).toBeLessThan(20);
  expect(longest).toBeLessThan(1000);
}, 60_000);

/// Six hours of driving and six of standing by turns, a fix every five minutes and never a silence,
/// ending in the standing; then one position two minutes older than the newest.
async function lateAfter(id: string, days: number) {
  await db.insert(vehicle).values({ id, ident: id, name: id, protocol: 'jt808' });
  const fixes: Fix[] = [];
  let lat = 40;
  for (let i = 0; i < days * 288; i++) {
    const driving = i % 144 < 72;
    if (driving) lat += (i % 288 < 144 ? 1 : -1) * 0.03;
    fixes.push({ at: START + i * 5 * MIN, lat, speed: driving ? 40 : 0 });
  }
  const newest = fixes.at(-1) as Fix;
  await send(id, fixes, newest.at + 5_000);
  await finish(id, newest.at + 5_000);
  await send(id, [{ ...newest, at: newest.at - 2 * MIN }], newest.at + 10_000);
  const [start = 0] = await startsOf(id, () => finish(id, newest.at + 10_000));
  const now = newest.at + HOUR;
  await runSweeps(new Date(now));
  const live = await intervalsOf(id);
  expect(live.filter((row) => row.what === 'trip:').length).toBe(days * 2);
  expect(await whole(id, now)).toEqual(live);
  return newest.at - start;
}

it('starts within hours of a late position, however long the stream before it', async () => {
  const short = await lateAfter('three-days', 3);
  expect(short).toBeLessThan(7 * HOUR);
  expect(await lateAfter('thirty-days', 30)).toBe(short);
}, 60_000);

/// Every trip begins inside one zone and ends inside the next, so each visit overlaps the trips on
/// both sides and no moment of the stream has nothing open.
it('does not follow overlapping visits and trips back to the first', async () => {
  const id = 'depots';
  await zone('West', 50, 1500);
  await zone('East', 50.1, 1500);
  await db.insert(vehicle).values({ id, ident: id, name: id, protocol: 'jt808' });
  const fixes: Fix[] = [];
  for (let i = 0; i < 2 * 1440; i++) {
    const [leg, minute] = [Math.floor(i / 60), i % 60];
    const way = Math.min(minute, 20) / 200;
    const lat = leg % 2 === 0 ? 50 + way : 50.1 - way;
    fixes.push({ at: START + i * MIN, lat, speed: minute > 0 && minute <= 20 ? 33 : 0 });
  }
  const newest = fixes.at(-1) as Fix;
  await send(id, fixes, newest.at + 5_000);
  await send(id, [{ ...newest, at: newest.at - MIN / 2 }], newest.at + 10_000);
  const [start = 0] = await startsOf(id, () => finish(id, newest.at + 10_000));
  expect(newest.at - start).toBeLessThan(HOUR);
  const now = newest.at + HOUR;
  await runSweeps(new Date(now));
  const live = await intervalsOf(id);
  expect(live.filter((row) => row.what.startsWith('geofence-visit')).length).toBeGreaterThan(40);
  expect(await whole(id, now)).toEqual(live);
}, 60_000);
