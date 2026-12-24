// An ident no unit holds yet is still guarded: a batch of it and the claim that gives it a unit
// hold the ident's lane, so the batch never feeds a unit it did not take the unit's lane for.
import type { IngestBatch, IngestPosition } from '@routly/contract';
import { expect, it, vi } from 'vitest';

/// Pauses the batch's turn on the claim lane of `race-ident` until the test releases it, after the
/// test has made the claim.
let onIdent: ((done: () => void) => void) | undefined;
vi.mock('../../adapters/engine/lanes.js', async (original) => {
  const real = await original<typeof import('../../adapters/engine/lanes.js')>();
  return {
    ...real,
    serially: async (lanes: string | string[], work: () => Promise<unknown>) => {
      const keys = Array.isArray(lanes) ? lanes : [lanes];
      if (onIdent && keys.includes(real.identLane('race-ident'))) {
        const hook = onIdent;
        onIdent = undefined;
        await new Promise<void>((done) => hook(done));
      }
      return real.serially(lanes, work);
    },
  };
});

const { eq } = await import('drizzle-orm');
const { db } = await import('../../db/client.js');
const { telemetry } = await import('../../db/schema.js');
const { ingestBatch } = await import('./ingest.js');
const { serially, unitLane } = await import('../../adapters/engine/index.js');
const { addUnit } = await import('../fleet/index.js');

const at = new Date(Date.UTC(2026, 4, 4, 8, 0, 0)).toISOString();

const pos = (ident: string): IngestPosition => ({
  ident,
  timestamp: at,
  receivedAt: at,
  'position.latitude': 59.33,
  'position.longitude': 18.06,
  'position.speed': 50,
  'position.direction': 0,
  'position.altitude': 20,
  params: { 'position.valid': true, 'jt808.status': 1 },
});

const tick = () => new Promise<void>((done) => setTimeout(done, 20));

it('takes the lane of a unit claimed while its batch sits between the owners read and the turn', async () => {
  let paused = () => {};
  const atGate = new Promise<void>((done) => (paused = done));
  let release = () => {};
  const gate = new Promise<void>((done) => (release = done));
  onIdent = (done) => {
    paused();
    void gate.then(done);
  };

  const sending = ingestBatch({
    gateway: 'claims-test',
    sentAt: at,
    positions: [pos('race-ident')],
  } satisfies IngestBatch);
  await atGate;

  const made = await addUnit({ name: 'raced', ident: 'race-ident', plate: '', model: '' });
  if (!made) throw new Error('the claim did not make a unit');
  /// Hold the new unit's lane; the batch must queue there instead of applying under the ident lane.
  let free = () => {};
  const held = serially(unitLane(made.id), () => new Promise<void>((done) => (free = done)));
  release();
  await tick();
  expect(await db.select().from(telemetry).where(eq(telemetry.ident, 'race-ident'))).toHaveLength(
    0,
  );

  free();
  await held;
  expect(await sending).toMatchObject({ positions: 1 });
  expect(await db.select().from(telemetry).where(eq(telemetry.ident, 'race-ident'))).toHaveLength(
    1,
  );
});
