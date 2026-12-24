// A recompute reads a unit's sensors again at each chunk's turn: an edit made while the recompute
// sits between chunks reaches the chunks that follow and helps re-arm the history under it.
import type { IngestPosition } from '@routly/contract';
import { and, eq } from 'drizzle-orm';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const lane = vi.hoisted(() => ({
  count: 0,
  holdAt: 0,
  entered: undefined as (() => void) | undefined,
  release: () => {},
}));

vi.mock('./lanes.js', async (original) => {
  const real = await original<typeof import('./lanes.js')>();
  return {
    ...real,
    serially: async <T>(
      lanes: Parameters<typeof real.serially>[0],
      work: () => Promise<T>,
    ): Promise<T> => {
      lane.count += 1;
      if (lane.holdAt > 0 && lane.count === lane.holdAt) {
        lane.entered?.();
        await new Promise<void>((resolve) => {
          lane.release = resolve;
        });
      }
      return await real.serially(lanes, work);
    },
  };
});

const { db } = await import('../../db/client.js');
const { calcState, interval, sensor, vehicle } = await import('../../db/schema.js');
const { limits } = await import('../../config/limits.js');
const { ingestBatch } = await import('../../domain/ingest/index.js');
const { changeSensor } = await import('../../domain/sensors/index.js');
const { requestReplay } = await import('./ask.js');
const { pendingReplays } = await import('./feed.js');
const { runReplays } = await import('./replay.js');

const START = Date.UTC(2026, 4, 4, 8, 0, 0);
const MIN = 60_000;
const at = (minute: number) => new Date(START + minute * MIN);
const UNIT = 'sensor-edit';
const DRIVE = 5;
const PARK = 15;

/// Five minutes at 50 km/h with `io.ign2` on, then parked with it off. The old formula reads
/// `io.ign`, which stays off, so only the edited formula sees a trip.
const pos = (minute: number): IngestPosition => {
  const moving = minute < DRIVE;
  return {
    ident: UNIT,
    timestamp: at(minute).toISOString(),
    receivedAt: at(minute).toISOString(),
    'position.latitude': 59.33 + (moving ? minute / 1000 : (DRIVE - 1) / 1000),
    'position.longitude': 18.06,
    'position.speed': moving ? 50 : 0,
    'position.direction': 0,
    'position.altitude': 20,
    params: {
      'position.valid': true,
      'jt808.status': 0,
      'io.ign': 0,
      'io.ign2': moving ? 1 : 0,
    },
  };
};
const ignitionOf = async () =>
  (
    await db
      .select({ id: sensor.id })
      .from(sensor)
      .where(and(eq(sensor.vehicleId, UNIT), eq(sensor.type, 'ignition')))
  )[0]?.id ?? '';
const trips = async (unit: string) =>
  (await db.select().from(interval).where(eq(interval.vehicleId, unit)))
    .filter((row) => row.type === 'trip')
    .sort((a, b) => a.begin.getTime() - b.begin.getTime())
    .map((row) => [row.begin.getTime(), row.end.getTime()]);
const forget = async () => await db.delete(calcState).where(eq(calcState.name, 'replay'));

beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));
afterEach(() => vi.useRealTimers());

it('reads the sensors again at each chunk so an edit made during a recompute reaches it', async () => {
  await db.insert(vehicle).values({ id: UNIT, ident: UNIT, name: 'Edit', protocol: 'jt808' });
  await changeSensor(UNIT, await ignitionOf(), { formula: 'io.ign' });
  await forget();
  vi.setSystemTime(at(PARK + 1));
  await ingestBatch({
    gateway: 't',
    sentAt: new Date().toISOString(),
    positions: Array.from({ length: PARK }, (_, minute) => pos(minute)),
  });
  await forget();
  expect(await trips(UNIT)).toEqual([]);

  const chunk = limits.units.replayChunk;
  const turns = limits.units.replayChunksPerSweep;
  const units = limits.units as { replayChunk: number; replayChunksPerSweep: number };
  units.replayChunk = 3;
  units.replayChunksPerSweep = 20;
  try {
    await requestReplay(UNIT, new Date(0));
    lane.count = 0;
    lane.holdAt = 2;
    lane.release = () => {};
    const held = new Promise<void>((resolve) => {
      lane.entered = resolve;
    });
    vi.setSystemTime(at(PARK + 2));
    const running = runReplays(at(PARK + 2));
    /// Chunk one has read the old formula and its turn is done; the second chunk is held.
    await held;
    const edited = await changeSensor(UNIT, await ignitionOf(), { formula: 'io.ign2' });
    expect(edited).not.toHaveProperty('error');
    lane.holdAt = 0;
    lane.release();
    await running;
    expect(await pendingReplays([UNIT])).toEqual(new Map());

    const editedTrips = await trips(UNIT);
    expect(editedTrips).toHaveLength(1);
    /// A fresh recompute under the new formula is the history the edit must have produced.
    units.replayChunk = chunk;
    units.replayChunksPerSweep = turns;
    await requestReplay(UNIT, new Date(0));
    await runReplays(at(PARK + 3));
    expect(await trips(UNIT)).toEqual(editedTrips);
  } finally {
    units.replayChunk = chunk;
    units.replayChunksPerSweep = turns;
  }
});
