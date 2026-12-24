import type { IngestPosition } from '@routly/contract';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { db } = await import('../db/client.js');
const { calcState, deviceLog, interval, sensor, telemetry, vehicle } = await import(
  '../db/schema.js'
);
const { ingestBatch } = await import('./ingest/ingest.js');
const { tripsBetween } = await import('./ingest/trips.js');
const { ALL, pendingReplays, requestReplay, runReplays, serially, storedFixes, unitLane } =
  await import('../adapters/engine/index.js');
const { limits } = await import('../config/limits.js');
const { runSweeps } = await import('../jobs/intervals.js');
const { and, eq } = await import('drizzle-orm');

const START = Date.UTC(2026, 4, 4, 8, 0, 0);
const MIN = 60_000;
const DAY = 24 * 60 * MIN;
/// A tenth of a kilometre a minute, north: eleven fixes are 1.112 km.
const STEP_KM = 0.1112;

const at = (minute: number) => new Date(START + minute * MIN);
const pos = (
  ident: string,
  minute: number,
  patch: Partial<IngestPosition> = {},
): IngestPosition => ({
  ident,
  timestamp: at(minute).toISOString(),
  receivedAt: at(minute).toISOString(),
  'position.latitude': 59.33 + minute / 1000,
  'position.longitude': 18.06,
  'position.speed': 50,
  'position.direction': 0,
  'position.altitude': 20,
  ...patch,
  params: { 'position.valid': true, 'jt808.status': 1, ...patch.params },
});
const sec = (s: number) => new Date(START + s * 1_000);
const secPos = (ident: string, s: number, speed: number): IngestPosition => ({
  ident,
  timestamp: sec(s).toISOString(),
  receivedAt: sec(s).toISOString(),
  'position.latitude': 59.33 + s / 10_000,
  'position.longitude': 18.06,
  'position.speed': speed,
  'position.direction': 0,
  'position.altitude': 20,
  params: { 'position.valid': true, 'jt808.status': 1 },
});
const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const moving = (id: string, a: number, b: number) => range(a, b).map((m) => pos(id, m));
const parked = (id: string, a: number, b: number) =>
  range(a, b).map((m) =>
    pos(id, m, {
      params: { 'jt808.status': 0 },
      'position.speed': 0,
      'position.latitude': 59.33 + (a - 1) / 1000,
    }),
  );

/// The batch arrives a few seconds after its newest fix, as it does on a live uplink.
async function send(positions: IngestPosition[], arrives?: number) {
  const newest = Math.max(...positions.map((p) => Date.parse(p.timestamp)));
  vi.setSystemTime(arrives ?? newest + 5_000);
  await ingestBatch({ gateway: 't', sentAt: new Date().toISOString(), positions });
}
const sweep = (minute: number) => runSweeps(at(minute));
const unit = async (id: string) =>
  await db.insert(vehicle).values({ id, ident: id, name: id, protocol: 'jt808' });
const trips = async (id: string) =>
  (await db.select().from(interval).where(eq(interval.vehicleId, id)))
    .filter((row) => row.type === 'trip')
    .sort((a, b) => a.begin.getTime() - b.begin.getTime())
    .map((row) => ({
      begin: row.begin.getTime(),
      end: row.end.getTime(),
      km: (row.metrics as { distance?: number }).distance ?? 0,
      metrics: row.metrics,
    }));

beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));
afterEach(() => vi.useRealTimers());

it('counts a batch the uplink sent twice once', async () => {
  await unit('twice');
  await send(moving('twice', 0, 10));
  await send(moving('twice', 0, 10));
  await send(parked('twice', 11, 20));

  const [trip, ...rest] = await trips('twice');
  expect(rest).toEqual([]);
  expect(trip?.km).toBeCloseTo(10 * STEP_KM, 2);
});

/// The units here send no odometer, so the rebuilt trip has to leave the reading out rather than
/// start it at zero.
it('rebuilds the trip when an older batch lands after a newer one', async () => {
  await unit('late');
  await send(moving('late', 5, 10));
  await send(moving('late', 0, 4), at(10).getTime() + 10_000);
  await send(parked('late', 11, 20));
  await sweep(40);

  const [trip, ...rest] = await trips('late');
  expect(rest).toEqual([]);
  expect(trip?.begin).toBe(at(0).getTime());
  expect(trip?.km).toBeCloseTo(10 * STEP_KM, 2);
  expect(trip?.metrics).not.toHaveProperty('odometerStart', 0);
});

/// The issue's stream: a fix at 0 s, then a late fix at 49 s that joins it into a trip too short to
/// keep on its own, with the later fixes on their own schedule. The recompute starts at the kept
/// fix before the late one, not at the late fix.
it('keeps the trip a late fix completes by starting its recompute at the kept fix before it', async () => {
  await unit('late301');
  await db
    .update(vehicle)
    .set({ trip: { gapMinutes: 1, minMovingSeconds: 10, shortestSeconds: 30 } })
    .where(eq(vehicle.id, 'late301'));
  await send([secPos('late301', 0, 95)], sec(96).getTime());
  await send([secPos('late301', 258, 100), secPos('late301', 267, 55)], sec(282).getTime());
  await send(
    [
      secPos('late301', 49, 10),
      secPos('late301', 320, 10),
      secPos('late301', 359, 55),
      secPos('late301', 397, 55),
    ],
    sec(397).getTime(),
  );
  await runSweeps(sec(700));
  const live = await trips('late301');
  expect(live.map((trip) => [trip.begin, trip.end])).toEqual([
    [START, sec(49).getTime()],
    [sec(258).getTime(), sec(397).getTime()],
  ]);

  await requestReplay('late301', sec(0));
  await finish(sec(700));
  await runSweeps(sec(700));
  expect(await trips('late301')).toEqual(live);
});

/// Two minutes of fixes one minute apart make a trip too short to keep. A late fix a minute after
/// them makes it long enough, and the walk back has to cross every kept fix, not just one gap.
it('walks back across a chain of kept fixes to the trip a late fix lengthens', async () => {
  await unit('chain301');
  await db
    .update(vehicle)
    .set({ trip: { gapMinutes: 2, shortestSeconds: 150 } })
    .where(eq(vehicle.id, 'chain301'));
  await send(
    [secPos('chain301', 0, 50), secPos('chain301', 60, 50), secPos('chain301', 120, 50)],
    sec(125).getTime(),
  );
  await send([secPos('chain301', 1200, 50)], sec(1205).getTime());
  await send([secPos('chain301', 180, 50)], sec(1210).getTime());
  await runSweeps(sec(2000));
  const live = await trips('chain301');
  expect(live.map((trip) => [trip.begin, trip.end])).toEqual([[START, sec(180).getTime()]]);

  await requestReplay('chain301', sec(0));
  await finish(sec(2000));
  await runSweeps(sec(2000));
  expect(await trips('chain301')).toEqual(live);
});

it('rejoins a trip a silence closed when the batches inside the silence land last', async () => {
  await unit('stalled');
  await send(moving('stalled', 0, 10));
  /// Sixteen minutes on, with the two batches between still on their way: the trip ends at 10.
  await send(moving('stalled', 26, 35));
  await send(moving('stalled', 11, 25), at(40).getTime());
  await send(parked('stalled', 36, 45));
  await sweep(70);

  const [trip, ...rest] = await trips('stalled');
  expect(rest).toEqual([]);
  expect(trip?.begin).toBe(at(0).getTime());
  expect(trip?.km).toBeCloseTo(35 * STEP_KM, 1);
});

it('ends a trip at a silence inside one batch, rather than driving through the night', async () => {
  await unit('night');
  await send([...moving('night', 0, 5), ...moving('night', 600, 605)]);
  await send(parked('night', 606, 615));

  const found = await trips('night');
  expect(found).toHaveLength(2);
  expect(found[0]?.end).toBeLessThanOrEqual(at(5).getTime());
  expect(found[1]?.begin).toBe(at(600).getTime());
  expect(Math.max(...found.map((trip) => trip.km))).toBeLessThan(1);
});

it('keeps one trip when the sweep runs while the next batch is still on its way', async () => {
  await unit('lag');
  await send(moving('lag', 0, 5));
  await sweep(9);
  await send(moving('lag', 6, 10));
  await send(parked('lag', 11, 20));

  expect(await trips('lag')).toHaveLength(1);
});

it('drops a fix at 0,0 and a fix that jumps a country away', async () => {
  await unit('zero');
  await unit('jump');
  await send(
    moving('zero', 0, 10).map((p, i) =>
      i === 5 ? { ...p, 'position.latitude': 0, 'position.longitude': 0 } : p,
    ),
  );
  await send(parked('zero', 11, 20));
  await send(
    moving('jump', 0, 10).map((p, i) =>
      i === 5 ? { ...p, 'position.latitude': 52.2, 'position.longitude': 21 } : p,
    ),
  );
  await send(parked('jump', 11, 20));

  expect((await trips('zero'))[0]?.km).toBeCloseTo(10 * STEP_KM, 2);
  expect((await trips('jump'))[0]?.km).toBeCloseTo(10 * STEP_KM, 2);
});

it('keeps the odometer and the position through a batch without one and an older batch', async () => {
  await unit('odo');
  await send([pos('odo', 10, { params: { 'jt808.0x01': 123450 } })]);
  await send([pos('odo', 11)]);
  await send(
    [
      pos('odo', 0, {
        'position.latitude': 1,
        'position.longitude': 1,
        'position.speed': 0,
        params: { 'jt808.status': 0 },
      }),
    ],
    at(12).getTime(),
  );

  const row = (await db.select().from(vehicle).where(eq(vehicle.id, 'odo')))[0];
  expect(row?.mileageKm).toBe(12345);
  /// The fleet report falls back to it while the Mileage sensor has no reading.
  expect(row?.odometerKm).toBe(12345);
  expect(row?.lat).toBeCloseTo(59.341, 3);
  expect(row?.acc).toBe(true);
});

it('keeps acc from the protocol ignition for a unit with no Ignition sensor', async () => {
  await unit('bare');
  await db.delete(sensor).where(and(eq(sensor.vehicleId, 'bare'), eq(sensor.type, 'ignition')));
  await send(moving('bare', 0, 2));
  await send(parked('bare', 3, 4));

  const rows = await db
    .select()
    .from(telemetry)
    .where(eq(telemetry.ident, 'bare'))
    .orderBy(telemetry.at);
  expect(rows.map((r) => r.acc)).toEqual([true, true, true, false, false]);
});

it('keeps rssi from the Signal sensor', async () => {
  await unit('sig');
  await send([pos('sig', 0, { params: { 'jt808.0x30': 21 } }), pos('sig', 1)]);

  const rows = await db
    .select()
    .from(telemetry)
    .where(eq(telemetry.ident, 'sig'))
    .orderBy(telemetry.at);
  /// A message that carries no signal has no Signal reading, and keeps the column's 0.
  expect(rows.map((r) => r.rssi)).toEqual([21, 0]);
});

it('keeps a batch whose Signal reading rssi cannot hold', async () => {
  await unit('huge');
  await send([pos('huge', 0, { params: { 'jt808.0x30': 2 ** 40 } }), pos('huge', 1)]);

  const rows = await db.select().from(telemetry).where(eq(telemetry.ident, 'huge'));
  expect(rows.map((r) => r.rssi)).toEqual([0, 0]);
  expect(rows.every((r) => r.acc)).toBe(true);
});

it('rejoins a trip the sweep closed when the rest of it arrives after the sweep', async () => {
  await unit('swept');
  await send(moving('swept', 0, 10));
  /// The sweep stands fifteen minutes behind the clock and closes the trip two minutes after its last fix.
  await sweep(28);
  await send(moving('swept', 11, 20), at(30).getTime());
  await send(parked('swept', 21, 30));
  await sweep(60);

  const [trip, ...rest] = await trips('swept');
  expect(rest).toEqual([]);
  expect(trip?.km).toBeCloseTo(20 * STEP_KM, 2);
});

it('feeds a batch once when a sweep is asked for while the batch is being written', async () => {
  await unit('race');
  await send(moving('race', 5, 10));
  /// An older batch leaves a recompute waiting for the next sweep.
  await send(moving('race', 0, 4), at(10).getTime() + 10_000);

  /// The sweep is asked for while the queue is held, then the next batch comes in. Where the batch
  /// could be written ahead of the queue, the sweep would recompute from its fixes and the feed
  /// behind it would hand them over again; held in the queue, the batch never gets written here.
  let release = () => {};
  const held = serially(ALL, () => new Promise<void>((done) => (release = done)));
  const sweeping = sweep(20);
  const sending = send(moving('race', 11, 20));
  const written = async () =>
    (await db.select().from(telemetry).where(eq(telemetry.ident, 'race'))).length;
  for (let i = 0; i < 20 && (await written()) < 21; i++)
    await new Promise((r) => setTimeout(r, 10));
  release();
  await Promise.all([held, sending, sweeping]);
  await send(parked('race', 21, 30));
  await sweep(60);

  const [trip, ...rest] = await trips('race');
  expect(rest).toEqual([]);
  expect(trip?.km).toBeCloseTo(20 * STEP_KM, 2);
});

it('stores a fix stamped a day ahead as bad, so the fixes after it still count', async () => {
  await unit('ahead');
  await send([pos('ahead', 24 * 60)], at(0).getTime());
  await send(moving('ahead', 1, 10));
  await send(parked('ahead', 11, 20));

  const row = (await db.select().from(vehicle).where(eq(vehicle.id, 'ahead')))[0];
  expect(row?.lat).toBeCloseTo(59.34, 3);
  expect((await trips('ahead'))[0]?.km).toBeCloseTo(9 * STEP_KM, 2);
});

it("counts an idle after midnight in the idle time of the night's trip", async () => {
  await unit('midnight');
  const day = Date.UTC(2026, 4, 4);
  const clock = (minutes: number) => new Date(day + minutes * MIN);
  await db.insert(interval).values([
    {
      id: 'm-trip',
      vehicleId: 'midnight',
      type: 'trip',
      begin: clock(-10),
      end: clock(30),
      metrics: {},
    },
    {
      id: 'm-idle',
      vehicleId: 'midnight',
      type: 'idle',
      begin: clock(10),
      end: clock(15),
      metrics: {},
    },
  ]);

  const [trip] = (await tripsBetween('midnight', day - DAY, day, { withDrivers: false })) ?? [];
  expect(trip?.idleMs).toBe(5 * MIN);
});

/// One spiked fix on a standing vehicle reads as moving. The idle has to run through it: split there,
/// each half falls under the five-minute floor and the whole wait goes unrecorded.
it('keeps an idle whole across one fix that reads as moving', async () => {
  await unit('spike');
  const every20s = range(0, 36).map((i) => {
    const minute = i / 3;
    return pos('spike', minute, {
      'position.latitude': 59.33,
      'position.speed': i === 18 ? 6 : 0,
    });
  });
  await send(every20s);
  await send(parked('spike', 13, 20));

  const idles = (await db.select().from(interval).where(eq(interval.vehicleId, 'spike'))).filter(
    (row) => row.type === 'idle',
  );
  expect(idles.map((row) => [row.begin.getTime(), row.end.getTime()])).toEqual([
    [at(0).getTime(), at(12).getTime()],
  ]);
});

const units = limits.units as {
  replayChunk: number;
  replayChunksPerSweep: number;
  replayMostFailures: number;
};
const { replayChunk, replayChunksPerSweep, replayMostFailures } = units;
const read = storedFixes.chunk;
afterEach(() => {
  Object.assign(units, { replayChunk, replayChunksPerSweep, replayMostFailures });
  vi.restoreAllMocks();
});
/// Sweeps until no recompute is left, never more than a hundred times.
async function finish(now = at(90)) {
  for (let n = 0; n < 100; n++) {
    await runReplays(now);
    if ((await db.select().from(calcState).where(eq(calcState.name, 'replay'))).length === 0)
      return;
  }
  throw new Error('the recompute never ended');
}
/// The unit recomputed from minute 0 at this chunk size, and its trips.
async function recompute(id: string, most: number) {
  units.replayChunk = most;
  await requestReplay(id, at(0));
  await finish();
  return trips(id);
}

/// Chunks of three end at minutes 2, 5 and 8: the third on the jump, held back for want of a fix
/// after it and read again at the head of the fourth.
it('recomputes a unit in chunks exactly as in one pass, across a jump and a silence', async () => {
  await unit('chunked');
  const jump = pos('chunked', 8, { 'position.latitude': 60.33 });
  await send([
    ...moving('chunked', 0, 7),
    jump,
    ...moving('chunked', 9, 15),
    ...moving('chunked', 40, 50),
  ]);
  await send(parked('chunked', 51, 60));
  await sweep(90);
  const whole = await recompute('chunked', 10_000);
  expect(whole).toHaveLength(2);

  const ends: number[] = [];
  vi.spyOn(storedFixes, 'chunk').mockImplementation(async (...args) => {
    const rows = await read(...args);
    if (args[3] > 1) ends.push(Date.parse(rows.at(-1)?.timestamp ?? ''));
    return rows;
  });
  expect(await recompute('chunked', 3)).toEqual(whole);
  expect(ends.slice(0, 3)).toEqual([at(2), at(5), at(8)].map((d) => d.getTime()));
  expect(await recompute('chunked', 1)).toEqual(whole);
});

it.each([
  ['rejects', { 'position.latitude': 59.339 }],
  ['accepts', { 'position.latitude': 60.331, 'position.longitude': 18.071 }],
] as const)(
  'resumes a batch that ended in a jump when the next batch %s it',
  async (verdict, next) => {
    const id = `live-${verdict}`;
    await unit(id);
    await send([...moving(id, 0, 7), pos(id, 8, { 'position.latitude': 60.33 })]);
    await send([pos(id, 9, next)]);
    await sweep(90);
    const live = await trips(id);
    expect(live).toHaveLength(1);

    await recompute(id, 10_000);
    await sweep(90);
    expect(await trips(id)).toEqual(live);
  },
);

it.each([
  ['rejects', { 'position.latitude': 59.339 }],
  ['accepts', { 'position.latitude': 60.331, 'position.longitude': 18.071 }],
] as const)(
  'keeps an undecided live carry across a recompute when the next batch %s it',
  async (verdict, next) => {
    const id = `replay-${verdict}`;
    await unit(id);
    await send([...moving(id, 0, 7), pos(id, 8, { 'position.latitude': 60.33 })]);
    await recompute(id, 10_000);
    expect(
      await db
        .select()
        .from(calcState)
        .where(and(eq(calcState.deviceKey, id), eq(calcState.name, 'live-jump'))),
    ).toHaveLength(1);

    await send([pos(id, 9, next)]);
    await sweep(90);
    const live = await trips(id);
    expect(live).toHaveLength(1);

    await recompute(id, 10_000);
    await sweep(90);
    expect(await trips(id)).toEqual(live);
  },
);

/// A late fix agrees with a jump the live feed held back, so the recompute accepts the jump and
/// ends without a held fix. Its old carry must not be fed again beside the next live one.
it('clears a live jump carry when a recompute resolves it', async () => {
  const id = 'late-carry';
  await unit(id);
  await send([...moving(id, 0, 7), pos(id, 8, { 'position.latitude': 60.33 })]);
  const carries = () =>
    db
      .select()
      .from(calcState)
      .where(and(eq(calcState.deviceKey, id), eq(calcState.name, 'live-jump')));
  expect(await carries()).toHaveLength(1);

  await send([pos(id, 7.5, { 'position.latitude': 60.331 })]);
  await recompute(id, 10_000);
  expect(await carries()).toHaveLength(0);

  await send([pos(id, 9, { 'position.latitude': 60.331 })]);
  await sweep(90);
  const live = await trips(id);
  expect(live).toHaveLength(1);
  await recompute(id, 10_000);
  await sweep(90);
  expect(await trips(id)).toEqual(live);
});

it('ends a recompute whose newest fix is a held jump, which one pass drops too', async () => {
  await unit('jumped');
  await send([...moving('jumped', 0, 15), pos('jumped', 16, { 'position.latitude': 60.33 })]);
  await sweep(90);
  /// Nothing parks the unit, so the sweep after each recompute is what closes its trip.
  const closed = async (most: number) => {
    await recompute('jumped', most);
    await sweep(90);
    return trips('jumped');
  };
  const whole = await closed(10_000);
  expect(whole).toHaveLength(1);
  expect(await closed(3)).toEqual(whole);
  expect(await closed(1)).toEqual(whole);
});

/// Every chunk is its own turn of the engine's queue, so another unit's batch goes between two; a
/// failure leaves the cursor, a sweep before the resume leaves the unit's open trip alone, and the
/// resume picks up at the cursor.
it('resumes a recompute a failure stopped, past a sweep that leaves the unit alone', async () => {
  await unit('resumed');
  await send([...moving('resumed', 0, 15), ...moving('resumed', 40, 50)]);
  await send(parked('resumed', 51, 60));
  await sweep(90);
  const whole = await recompute('resumed', 4);
  expect(whole).toHaveLength(2);

  const order: string[] = [];
  let chunks = 0;
  let enteredFirst = () => {};
  const firstChunk = new Promise<void>((done) => (enteredFirst = done));
  let releaseFirst = () => {};
  const firstGate = new Promise<void>((done) => (releaseFirst = done));
  const failing = vi.spyOn(storedFixes, 'chunk').mockImplementation(async (...args) => {
    if (args[3] > 1) {
      chunks += 1;
      order.push('chunk');
      if (chunks === 1) {
        enteredFirst();
        await firstGate;
      }
      if (chunks > 1) throw new Error('the database went away');
    }
    return read(...args);
  });
  await requestReplay('resumed', at(0));
  const run = runReplays(at(90));
  await firstChunk;
  /// The other unit's turn is a root turn, not a nested one: it runs while the resumed chunk waits.
  await serially(unitLane('other'), async () => order.push('other unit'));
  releaseFirst();
  expect(await run).toBe(0);
  expect(order).toEqual(['chunk', 'other unit', 'chunk']);
  const engineSide = () => engineSideOf('resumed');
  const halfway = await engineSide();
  expect(halfway.states.length).toBeGreaterThan(0);
  expect((await sweep(200)).replayed).toBe(0);
  expect(await engineSide()).toEqual(halfway);
  failing.mockRestore();

  const starts: Date[] = [];
  vi.spyOn(storedFixes, 'chunk').mockImplementation(async (...args) => {
    if (args[3] > 1) starts.push(args[1]);
    return read(...args);
  });
  await finish(at(200));
  expect(starts[0]?.getTime()).toBeGreaterThan(at(0).getTime());
  expect(await trips('resumed')).toEqual(whole);
});

/// Minute 2 lands while the recompute is past it, two chunks a sweep: the fix was never fed and the
/// states are beyond it, so the recompute goes back to it rather than losing it.
it('takes a late fix behind the cursor into a recompute under way, over several sweeps', async () => {
  await unit('gap');
  await send([...moving('gap', 0, 1), ...moving('gap', 3, 15), ...moving('gap', 40, 50)]);
  await send(parked('gap', 51, 60));
  await sweep(90);
  const before = await trips('gap');
  units.replayChunk = 3;
  units.replayChunksPerSweep = 2;
  await requestReplay('gap', at(0));
  expect(await runReplays(at(90))).toBe(0);

  await send([pos('gap', 2, { 'position.longitude': 18.065 })], at(90).getTime());
  await finish();
  const chunked = await trips('gap');
  expect(chunked[0]?.km).toBeGreaterThan((before[0]?.km ?? 0) + 0.3);
  units.replayChunksPerSweep = replayChunksPerSweep;
  expect(await recompute('gap', 10_000)).toEqual(chunked);
});

it('gives every unit a chunk in turn, the oldest ask first, however long one backlog is', async () => {
  await unit('long');
  await unit('short');
  await send(moving('long', 0, 30));
  await send(moving('short', 0, 30));
  units.replayChunk = 3;
  units.replayChunksPerSweep = 4;
  await requestReplay('long', at(0));
  await requestReplay('short', at(0));
  const asked: string[] = [];
  vi.spyOn(storedFixes, 'chunk').mockImplementation(async (...args) => {
    if (args[3] > 1) asked.push(args[0]);
    return read(...args);
  });
  expect(await runReplays(at(90))).toBe(0);
  /// A round's units chunk side by side, so each round names both units; only their order within
  /// the round is the engine's to choose.
  expect(asked).toHaveLength(4);
  expect(asked.slice(0, 2).sort()).toEqual(['long', 'short']);
  expect(asked.slice(2, 4).sort()).toEqual(['long', 'short']);
  const pending = await pendingReplays(['long', 'short']);
  expect(pending.get('long')?.next).toBe(pending.get('short')?.next);
  await finish();
  expect(await pendingReplays(['long', 'short'])).toEqual(new Map());
});

/// A failure that repeats is the data: after the most a recompute may fail in a row it is given up,
/// said in the unit's log, and its row goes so the sweeper closes the unit's trips again. A run that
/// finishes before that leaves no line, and a new ask starts the count again.
it('gives a recompute up after it fails sweep after sweep, and says so in the unit log', async () => {
  await unit('stuck');
  await send(moving('stuck', 0, 20));
  units.replayMostFailures = 3;
  const lines = async () =>
    (await db.select().from(deviceLog).where(eq(deviceLog.vehicleId, 'stuck'))).map((row) => [
      row.event,
      row.detail,
    ]);
  const broken = () =>
    vi.spyOn(storedFixes, 'chunk').mockImplementation(async (...args) => {
      if (args[0] === 'stuck' && args[3] > 1) throw new Error('a row the engine cannot read');
      return read(...args);
    });

  await requestReplay('stuck', at(0));
  const twice = broken();
  await runReplays(at(90));
  await runReplays(at(90));
  expect((await pendingReplays(['stuck'])).get('stuck')?.failures).toBe(2);
  twice.mockRestore();
  expect(await runReplays(at(90))).toBe(1);
  expect(await lines()).toEqual([]);

  await requestReplay('stuck', at(0));
  expect((await pendingReplays(['stuck'])).get('stuck')?.failures).toBeUndefined();
  broken();
  for (let n = 0; n < 3; n++) expect(await runReplays(at(90))).toBe(0);
  expect((await pendingReplays(['stuck'])).has('stuck')).toBe(false);
  expect(await lines()).toEqual([['recompute.failed', 'a row the engine cannot read']]);
  expect(await engineSideOf('stuck')).toEqual({ intervals: [], states: [] });
});

/// What the sweeper and the live feed would take up: a unit's trip intervals and engine states,
/// beside the connectivity monitor's own, which a sweep writes for any unit.
async function engineSideOf(id: string) {
  return {
    intervals: (await db.select().from(interval).where(eq(interval.vehicleId, id)))
      .filter((row) => row.type !== 'connectivity')
      .map((row) => [row.id, row.type, row.begin.getTime(), row.end.getTime()])
      .sort(),
    states: (await db.select().from(calcState).where(eq(calcState.deviceKey, id)))
      .filter(
        (row) => !row.name.startsWith('replay') && row.name !== 'interval:connectivity-monitor',
      )
      .map((row) => [row.name, row.state]),
  };
}
const pendingOf = async (id: string) => (await pendingReplays([id])).get(id);

/// The engine writes a chunk in one transaction with its cursor, so a chunk that fails while
/// feeding leaves the engine as the chunk before left it, and the next turn feeds that chunk again.
it('feeds a chunk again that failed part way, never the recompute from its start', async () => {
  await unit('refed');
  await send([...moving('refed', 0, 15), ...moving('refed', 40, 50)]);
  await send(parked('refed', 51, 60));
  await sweep(90);
  const whole = await recompute('refed', 3);
  expect(whole).toHaveLength(2);

  const starts: number[] = [];
  vi.spyOn(storedFixes, 'chunk').mockImplementation(async (...args) => {
    if (args[3] > 1) starts.push(args[1].getTime());
    return read(...args);
  });
  const { engineContext } = await import('../adapters/engine/index.js');
  const write = engineContext.states.setBatch;
  let broke = false;
  vi.spyOn(engineContext.states, 'setBatch').mockImplementation(async (writes) => {
    if (!broke && (starts.at(-1) ?? 0) >= at(5).getTime()) {
      broke = true;
      throw new Error('the database went away');
    }
    return write.call(engineContext.states, writes);
  });
  await requestReplay('refed', at(0));
  units.replayChunksPerSweep = 3;
  await runReplays(at(90));
  expect((await pendingOf('refed'))?.failures).toBe(1);
  const before = await engineSideOf('refed');
  await finish();
  const failedAt = starts.findIndex((start) => start >= at(5).getTime());
  expect(starts[failedAt + 1]).toBe(starts[failedAt]);
  expect(starts.slice(failedAt + 1).every((start) => start >= at(5).getTime())).toBe(true);
  expect(before.states.length).toBeGreaterThan(0);
  expect(await trips('refed')).toEqual(whole);
});

it('clears the failure count once a chunk gets further than any before it', async () => {
  await unit('onward');
  await send(moving('onward', 0, 20));
  units.replayChunk = 3;
  units.replayChunksPerSweep = 2;
  let reads = 0;
  vi.spyOn(storedFixes, 'chunk').mockImplementation(async (...args) => {
    if (args[3] > 1 && ++reads === 2) throw new Error('the database went away');
    return read(...args);
  });
  await requestReplay('onward', at(0));
  await runReplays(at(90));
  expect(await pendingOf('onward')).toMatchObject({ failures: 1, reached: at(2).toISOString() });
  await runReplays(at(90));
  const onward = await pendingOf('onward');
  expect(onward?.failures).toBeUndefined();
  expect(onward?.reached).toBe(at(8).toISOString());
  vi.restoreAllMocks();
  await finish();
});

/// A chunk that fails while feeding starts the unit again, and the chunks run again behind the
/// furthest point clear nothing, so the count goes up at the one spot until the recompute is given
/// up; what the chunks before it left in the engine goes with it.
it('counts a failure at one spot across restarts and gives the recompute up clean', async () => {
  await unit('wedged');
  await send(moving('wedged', 0, 20));
  units.replayChunk = 3;
  units.replayMostFailures = 3;
  let from = 0;
  vi.spyOn(storedFixes, 'chunk').mockImplementation(async (...args) => {
    if (args[3] > 1) from = args[1].getTime();
    return read(...args);
  });
  const { engineContext } = await import('../adapters/engine/index.js');
  const write = engineContext.states.setBatch;
  vi.spyOn(engineContext.states, 'setBatch').mockImplementation(async (writes) => {
    if (from >= at(5).getTime()) throw new Error('a state the engine cannot write');
    return write.call(engineContext.states, writes);
  });
  await requestReplay('wedged', at(0));
  await runReplays(at(90));
  expect(await pendingOf('wedged')).toMatchObject({ failures: 1, reached: at(5).toISOString() });
  await runReplays(at(90));
  expect(await pendingOf('wedged')).toMatchObject({ failures: 2, reached: at(5).toISOString() });
  expect((await engineSideOf('wedged')).states.length).toBeGreaterThan(0);
  await runReplays(at(90));
  expect(await pendingOf('wedged')).toBeUndefined();
  expect(await engineSideOf('wedged')).toEqual({ intervals: [], states: [] });
  const logged = await db.select().from(deviceLog).where(eq(deviceLog.vehicleId, 'wedged'));
  expect(logged.map((row) => row.detail)).toEqual(['a state the engine cannot write']);
});

it('leaves a failure out of the count of an ask made after the turn began', async () => {
  await unit('reasked');
  await send(moving('reasked', 0, 20));
  units.replayChunk = 3;
  await requestReplay('reasked', at(5));
  vi.spyOn(storedFixes, 'chunk').mockImplementation(async (...args) => {
    if (args[3] > 1) {
      await requestReplay('reasked', at(-10));
      throw new Error('the database went away');
    }
    return read(...args);
  });
  await runReplays(at(90));
  /// Started over from the new ask, still marked as begun: the live feed keeps leaving it alone.
  expect(await pendingOf('reasked')).toEqual({
    from: at(-10).toISOString(),
    ask: expect.any(String),
    askedAt: expect.any(String),
    began: expect.any(String),
    cuts: { from: at(5).toISOString(), open: expect.any(Object) },
  });
  vi.restoreAllMocks();
  await finish();
});

it('takes first in the next sweep the units the budget did not reach', async () => {
  for (const id of ['first', 'second', 'third']) {
    await unit(id);
    await send(moving(id, 0, 20));
  }
  units.replayChunk = 3;
  units.replayChunksPerSweep = 2;
  for (const id of ['first', 'second', 'third']) await requestReplay(id, at(0));
  const turns: string[] = [];
  vi.spyOn(storedFixes, 'chunk').mockImplementation(async (...args) => {
    if (args[3] > 1) turns.push(args[0]);
    return read(...args);
  });
  /// The clock moves on between the asks and the sweep, as it does on a live install.
  vi.setSystemTime(at(91));
  await runReplays(at(90));
  /// A round's units take their chunks side by side, so only which units ran is fixed, not the
  /// order their chunk reads landed in.
  expect([...turns].sort()).toEqual(['first', 'second']);
  /// The sweep after goes by the `updatedAt` the first one left, which follows when each chunk
  /// saved: read the rows to know which two units it must take.
  const left = await db
    .select({ deviceKey: calcState.deviceKey, updatedAt: calcState.updatedAt })
    .from(calcState)
    .where(eq(calcState.name, 'replay'));
  const next = [...left]
    .sort(
      (a, b) =>
        a.updatedAt.getTime() - b.updatedAt.getTime() || a.deviceKey.localeCompare(b.deviceKey),
    )
    .slice(0, 2)
    .map((row) => row.deviceKey);
  await runReplays(at(90));
  expect([...turns.slice(2)].sort()).toEqual([...next].sort());
  await finish();
});

/// The trip from minute 0 closes in the chunks before the one that fails while feeding the trip
/// from minute 40: giving up keeps it, drops what began from that chunk on, and every state.
it('keeps the trips the chunks before a given-up one wrote, and nothing from it on', async () => {
  await unit('halfway');
  await send([
    ...moving('halfway', 0, 10),
    ...parked('halfway', 11, 25),
    ...moving('halfway', 40, 50),
  ]);
  await send(parked('halfway', 51, 60));
  await sweep(90);
  units.replayChunk = 5;
  const whole = await recompute('halfway', 5);
  const before = whole.filter((trip) => trip.begin < at(25).getTime());
  expect(before).toHaveLength(1);
  expect(whole.length).toBeGreaterThan(before.length);

  units.replayMostFailures = 1;
  let from = 0;
  vi.spyOn(storedFixes, 'chunk').mockImplementation(async (...args) => {
    if (args[3] > 1) from = args[1].getTime();
    return read(...args);
  });
  const { engineContext } = await import('../adapters/engine/index.js');
  const write = engineContext.states.setBatch;
  vi.spyOn(engineContext.states, 'setBatch').mockImplementation(async (writes) => {
    if (from >= at(25).getTime()) throw new Error('a state the engine cannot write');
    return write.call(engineContext.states, writes);
  });
  await requestReplay('halfway', at(0));
  await runReplays(at(90));
  expect(await pendingOf('halfway')).toBeUndefined();
  expect(await trips('halfway')).toEqual(before);
  expect((await engineSideOf('halfway')).states).toEqual([]);
});

/// Late fixes keep asking for a recompute from before the spot where it fails; each ask starts it
/// again, behind the furthest it got, so the count goes on and the recompute is still given up.
it('keeps counting failures at one spot across new asks until it gives up', async () => {
  await unit('asking');
  await send(moving('asking', 0, 20));
  units.replayChunk = 3;
  units.replayMostFailures = 3;
  vi.spyOn(storedFixes, 'chunk').mockImplementation(async (...args) => {
    if (args[3] > 1 && args[1].getTime() >= at(5).getTime()) throw new Error('unreadable');
    return read(...args);
  });
  for (let n = 1; n <= 3; n++) {
    await requestReplay('asking', at(1));
    await runReplays(at(90));
    if (n < 3) expect((await pendingOf('asking'))?.failures).toBe(n);
  }
  expect(await pendingOf('asking')).toBeUndefined();
  const logged = await db.select().from(deviceLog).where(eq(deviceLog.vehicleId, 'asking'));
  expect(logged.map((row) => row.event)).toEqual(['recompute.failed']);
});
