import type { IngestPosition } from '@fleetsight-core/contract';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { db } = await import('../db/client.js');
const { interval, telemetry, vehicle } = await import('../db/schema.js');
const { ingestBatch } = await import('./ingest/ingest.js');
const { tripsBetween } = await import('./ingest/trips.js');
const { serially } = await import('../adapters/engine/index.js');
const { runSweeps } = await import('../jobs/intervals.js');
const { eq } = await import('drizzle-orm');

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
  params: { 'position.valid': true, 'engine.ignition.status': true, ...patch.params },
});
const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const moving = (id: string, a: number, b: number) => range(a, b).map((m) => pos(id, m));
const parked = (id: string, a: number, b: number) =>
  range(a, b).map((m) =>
    pos(id, m, {
      params: { 'engine.ignition.status': false },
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
const unit = async (id: string) => await db.insert(vehicle).values({ id, ident: id, name: id });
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
  await send([pos('odo', 10, { params: { 'vehicle.mileage': 12345 } })]);
  await send([pos('odo', 11)]);
  await send(
    [
      pos('odo', 0, {
        'position.latitude': 1,
        'position.longitude': 1,
        'position.speed': 0,
        params: { 'engine.ignition.status': false },
      }),
    ],
    at(12).getTime(),
  );

  const row = (await db.select().from(vehicle).where(eq(vehicle.id, 'odo')))[0];
  expect(row?.odometerKm).toBe(12345);
  expect(row?.lat).toBeCloseTo(59.341, 3);
  expect(row?.acc).toBe(true);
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
  const held = serially(() => new Promise<void>((done) => (release = done)));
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

  const [trip] = (await tripsBetween('midnight', day - DAY, day)) ?? [];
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
