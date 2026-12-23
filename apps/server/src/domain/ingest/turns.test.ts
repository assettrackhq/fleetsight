// A turn holds only the units it names: one unit's slow recompute does not delay another unit's
// batch, and a unit's own batches and recompute keep the order they were asked in.
import type { IngestBatch, IngestPosition } from '@routly/contract';
import { expect, it, vi } from 'vitest';

const { eq } = await import('drizzle-orm');
const { db } = await import('../../db/client.js');
const { telemetry, vehicle } = await import('../../db/schema.js');
const { ingestBatch } = await import('./ingest.js');
const { requestReplay, runReplays, serially, storedFixes, unitLane, waitingKeys } = await import(
  '../../adapters/engine/index.js'
);

const START = Date.UTC(2026, 4, 4, 8, 0, 0);
const MIN = 60_000;
const at = (minute: number) => new Date(START + minute * MIN);

const pos = (ident: string, minute: number): IngestPosition => ({
  ident,
  timestamp: at(minute).toISOString(),
  receivedAt: at(minute).toISOString(),
  'position.latitude': 59.33 + minute / 1000,
  'position.longitude': 18.06,
  'position.speed': 50,
  'position.direction': 0,
  'position.altitude': 20,
  params: { 'position.valid': true, 'jt808.status': 1 },
});

const batchOf = (...positions: IngestPosition[]): IngestBatch => ({
  gateway: 'turns-test',
  sentAt: new Date().toISOString(),
  positions,
});

const unit = async (id: string) =>
  await db.insert(vehicle).values({ id, ident: id, name: id, protocol: 'jt808' });

/// A batch of the given positions, applied as a turn of the unit's lane.
const send = (...positions: IngestPosition[]) => ingestBatch(batchOf(...positions));

const tick = () => new Promise<void>((done) => setTimeout(done, 10));

/// Resolves once `lane` has a waiting turn; the queue is not observed otherwise.
async function queued(lane: string, count = 1) {
  for (let tries = 0; tries < 200; tries++) {
    if (waitingKeys().filter((key) => key === lane).length >= count) return;
    await tick();
  }
  throw new Error(`no turn of ${lane} was queued`);
}

/// Holds the lane open until the returned release is called, and resolves once the turn has begun.
function hold(lane: string) {
  let release = () => {};
  let started = () => {};
  const begun = new Promise<void>((done) => (started = done));
  const done = serially(lane, () => {
    started();
    return new Promise<void>((finish) => (release = finish));
  });
  return {
    begun,
    release: () => release(),
    done,
  };
}

it("runs another unit's batch while one unit's recompute is held open", async () => {
  await unit('held-a');
  await unit('held-b');
  await send(pos('held-a', 0), pos('held-a', 1));
  await serially(unitLane('held-a'), () => requestReplay('held-a', at(0)));

  let release = () => {};
  let entered = () => {};
  const gate = new Promise<void>((done) => (release = done));
  const inside = new Promise<void>((done) => (entered = done));
  const read = storedFixes.chunk;
  const mocked = vi.spyOn(storedFixes, 'chunk').mockImplementation(async (...args) => {
    if (args[0] === 'held-a') {
      entered();
      await gate;
    }
    return read(...args);
  });

  const replaying = runReplays(at(10));
  try {
    await inside;
    /// The other unit's batch is not behind held-a's recompute turn.
    const outcome = await Promise.race([
      send(pos('held-b', 0)).then(() => 'sent'),
      new Promise((done) => setTimeout(() => done('waiting'), 2_000)),
    ]);
    expect(outcome).toBe('sent');
    const rows = await db.select().from(telemetry).where(eq(telemetry.ident, 'held-b'));
    expect(rows).toHaveLength(1);
  } finally {
    release();
    await replaying;
    mocked.mockRestore();
  }
});

it('keeps a batch of one unit from writing while that unit has a recompute chunk open', async () => {
  await unit('order-a');
  await send(pos('order-a', 0), pos('order-a', 1));
  await serially(unitLane('order-a'), () => requestReplay('order-a', at(0)));

  let release = () => {};
  let entered = () => {};
  const gate = new Promise<void>((done) => (release = done));
  const inside = new Promise<void>((done) => (entered = done));
  const read = storedFixes.chunk;
  const mocked = vi.spyOn(storedFixes, 'chunk').mockImplementation(async (...args) => {
    if (args[0] === 'order-a') {
      entered();
      await gate;
    }
    return read(...args);
  });

  const replaying = runReplays(at(10));
  let ingesting: Promise<unknown> | undefined;
  try {
    await inside;
    ingesting = send(pos('order-a', 2));
    const outcome = await Promise.race([
      ingesting.then(() => 'written'),
      new Promise((done) => setTimeout(() => done('waiting'), 200)),
    ]);
    /// The batch's write is inside its turn, which waits for the recompute chunk's lane.
    expect(outcome).toBe('waiting');
    expect(
      await db
        .select()
        .from(telemetry)
        .where(eq(telemetry.at, at(2))),
    ).toHaveLength(0);
  } finally {
    release();
    await replaying;
    await ingesting;
    mocked.mockRestore();
  }
  const rows = await db
    .select()
    .from(telemetry)
    .where(eq(telemetry.at, at(2)));
  expect(rows).toHaveLength(1);
});

it("reads a batch's fix when the recompute was asked after the batch, in that order", async () => {
  await unit('order-b');
  await send(pos('order-b', 0), pos('order-b', 1));
  await serially(unitLane('order-b'), () => requestReplay('order-b', at(0)));

  const held = hold(unitLane('order-b'));
  await held.begun;
  const ingesting = send(pos('order-b', 2));
  await queued(unitLane('order-b'));
  const replaying = runReplays(at(10));
  await queued(unitLane('order-b'), 2);

  const seen: string[][] = [];
  const read = storedFixes.chunk;
  const mocked = vi.spyOn(storedFixes, 'chunk').mockImplementation(async (...args) => {
    const rows = await read(...args);
    if (args[0] === 'order-b') seen.push(rows.map((row) => row.timestamp));
    return rows;
  });
  try {
    held.release();
    await Promise.all([held.done, ingesting, replaying]);
  } finally {
    mocked.mockRestore();
  }
  /// The recompute's turn came after the batch's, so its first chunk read the batch's fix.
  expect(seen[0]).toContain(at(2).toISOString());
});
