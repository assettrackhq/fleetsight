// Where the recompute of a late position starts: at the oldest episode the position can change,
// however long the stream before it, and with the result a whole-history recompute gives.
import type { IngestPosition } from '@routly/contract';
import { IntervalEngine } from 'fleet-telematics-engine';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { db } = await import('../db/client.js');
const { alert, calcState, interval, vehicle } = await import('../db/schema.js');
const { ingestBatch } = await import('./ingest/ingest.js');
const { saveAlert } = await import('./alerts/index.js');
const { createZone } = await import('./zones/index.js');
const { pendingReplays, planStart, requestReplay, runReplays, storedFixes, tripSettingsOf } =
  await import('../adapters/engine/index.js');
const { limits } = await import('../config/limits.js');
const { runSweeps } = await import('../jobs/intervals.js');
const { eq } = await import('drizzle-orm');

const START = Date.UTC(2026, 4, 4, 8, 0, 0);
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const units = limits.units;
const { replayChunk, replayLookBack, replayChunksPerSweep, replayMostFailures } = units;

beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));
afterEach(() => {
  Object.assign(units, {
    ...{ replayChunk, replayLookBack, replayChunksPerSweep, replayMostFailures },
  });
  vi.restoreAllMocks();
  vi.useRealTimers();
});

type Fix = { at: number; lat: number; speed: number; on?: boolean };

const position = (ident: string, { at, lat, speed, on = true }: Fix): IngestPosition => ({
  ident,
  timestamp: new Date(at).toISOString(),
  receivedAt: new Date(at).toISOString(),
  'position.latitude': lat,
  'position.longitude': 18.06,
  'position.speed': speed,
  'position.direction': 0,
  'position.altitude': 20,
  params: { 'position.valid': true, 'jt808.status': on ? 1 : 0 },
});

async function send(ident: string, fixes: Fix[], clock: number) {
  vi.setSystemTime(clock);
  const positions = fixes.map((fix) => position(ident, fix));
  await ingestBatch({ gateway: 't', sentAt: new Date().toISOString(), positions });
}

async function finish(id: string, now: number) {
  for (let n = 0; n < 1000; n++) {
    await runReplays(new Date(now));
    if (!(await pendingReplays([id])).has(id)) return;
  }
  throw new Error('the recompute never ended');
}

/// The first fix each recompute of the unit fed, while `work` runs; a new zone has the units of the
/// tests before recomputed beside it.
async function startsOf(id: string, work: () => Promise<void>): Promise<number[]> {
  const read = storedFixes.chunk;
  const starts: number[] = [];
  const spy = vi.spyOn(storedFixes, 'chunk').mockImplementation(async (...args) => {
    const rows = await read(...args);
    if (args[0] === id && !args[2] && args[3] > 1 && rows[0])
      starts.push(Date.parse(rows[0].timestamp));
    return rows;
  });
  await work();
  spy.mockRestore();
  return starts;
}

const intervalsOf = async (id: string) =>
  (await db.select().from(interval).where(eq(interval.vehicleId, id)))
    .filter((row) => row.type !== 'connectivity')
    .map((row) => ({
      what: `${row.type}:${row.partitionKey}`,
      begin: row.begin.toISOString(),
      end: row.end.toISOString(),
      metrics: row.metrics,
    }))
    .sort((a, b) => a.what.localeCompare(b.what) || a.begin.localeCompare(b.begin));

/// What a recompute over everything stored leaves, after what the live feed left.
async function whole(id: string, now: number) {
  await requestReplay(id, new Date(0));
  await finish(id, now);
  await runSweeps(new Date(now));
  return intervalsOf(id);
}

const zone = async (name: string, lat: number, radiusM: number) => {
  const shape = { kind: 'circle', lat, lon: 18.06, radiusM };
  const saved = await createZone({ name, colour: '#336699', shape }, null);
  if (!saved || 'error' in saved) throw new Error(JSON.stringify(saved));
  return saved.id;
};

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

/// The long streams come last: every sweep of the tests after them would read their units again.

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
