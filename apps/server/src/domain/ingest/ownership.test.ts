// Ident ownership cannot change under a batch that already read it: a rekey, a restore, a removal
// and a claim all hold the same unit and ident lanes, so the batch either takes its turn before the
// change or asks again with the lanes of the unit the ident now belongs to.
import type { IngestBatch, IngestPosition } from '@routly/contract';
import { expect, it, vi } from 'vitest';

type Arm = { key: string; hit: () => void; gate: Promise<void> };

/// Pauses the next `serially` call naming `key` either before it asks for its lanes (the window
/// between a batch reading its owners and taking the turn) or inside the work, holding the lanes.
let before: Arm | undefined;
let inside: Arm | undefined;

vi.mock('../../adapters/engine/lanes.js', async (original) => {
  const real = await original<typeof import('../../adapters/engine/lanes.js')>();
  return {
    ...real,
    serially: <T>(lanes: string | string[], work: () => Promise<T>): Promise<T> => {
      const keys = Array.isArray(lanes) ? lanes : [lanes];
      const stopBefore = before && keys.includes(before.key) ? before : undefined;
      if (stopBefore) {
        before = undefined;
        stopBefore.hit();
        return stopBefore.gate.then(() => real.serially(lanes, work));
      }
      const stopInside = inside && keys.includes(inside.key) ? inside : undefined;
      if (stopInside) {
        inside = undefined;
        return real.serially(lanes, async () => {
          stopInside.hit();
          await stopInside.gate;
          return work();
        });
      }
      return real.serially(lanes, work);
    },
  };
});

const { eq } = await import('drizzle-orm');
const { db } = await import('../../db/client.js');
const { telemetry, vehicle } = await import('../../db/schema.js');
const { ingestBatch } = await import('./ingest.js');
const { identLane, serially, unitLane } = await import('../../adapters/engine/index.js');
const { addUnit, changeUnit, removeUnit } = await import('../fleet/index.js');
const { restoreFromTrash, trashPage } = await import('../trash/index.js');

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

const batchOf = (ident: string): IngestBatch => ({
  gateway: 'ownership-test',
  sentAt: at,
  positions: [pos(ident)],
});

const tick = () => new Promise<void>((done) => setTimeout(done, 20));

function pauseBefore(key: string) {
  let paused = () => {};
  const hit = new Promise<void>((done) => (paused = done));
  let release = () => {};
  const gate = new Promise<void>((done) => (release = done));
  before = { key, hit: () => paused(), gate };
  return { hit, release };
}

function pauseInside(key: string) {
  let paused = () => {};
  const hit = new Promise<void>((done) => (paused = done));
  let release = () => {};
  const gate = new Promise<void>((done) => (release = done));
  inside = { key, hit: () => paused(), gate };
  return { hit, release };
}

/// Holds a unit's lane until `free` is called, to watch a batch queue there instead of applying.
async function holdLane(id: string) {
  let free = () => {};
  const turn = serially(unitLane(id), () => new Promise<void>((done) => (free = done)));
  await tick();
  return { free, turn };
}

it('takes the new unit lane when a rekey gives an unknown ident a unit mid-read', async () => {
  const made = await addUnit({ name: 'rekeyed', ident: 'race-rk-old', plate: '', model: '' });
  if (!made) throw new Error('the unit was not made');
  const arm = pauseBefore(identLane('race-rk-new'));

  const sending = ingestBatch(batchOf('race-rk-new'));
  let settled = false;
  void sending.then(() => {
    settled = true;
  });
  await arm.hit;

  const moved = await changeUnit(made.id, { ident: 'race-rk-new' });
  expect(moved).toMatchObject({ ident: 'race-rk-new' });
  const held = await holdLane(made.id);
  arm.release();
  await tick();
  expect(settled).toBe(false);

  held.free();
  await held.turn;
  expect(await sending).toMatchObject({ positions: 1, unknownIdents: [] });
});

it('takes the restored unit lane when a restore lands mid-read', async () => {
  const made = await addUnit({ name: 'restored', ident: 'race-rs', plate: '', model: '' });
  if (!made) throw new Error('the unit was not made');
  await removeUnit(made.id);
  const item = (await trashPage()).items.find((one) => one.recordId === made.id);
  if (!item) throw new Error('the unit is not in the trash');

  const arm = pauseBefore(identLane('race-rs'));
  const sending = ingestBatch(batchOf('race-rs'));
  let settled = false;
  void sending.then(() => {
    settled = true;
  });
  await arm.hit;

  const back = await restoreFromTrash(item.id);
  expect(back && 'item' in back).toBe(true);
  const held = await holdLane(made.id);
  arm.release();
  await tick();
  expect(settled).toBe(false);

  held.free();
  await held.turn;
  expect(await sending).toMatchObject({ positions: 1, unknownIdents: [] });
  expect(await db.select().from(vehicle).where(eq(vehicle.id, made.id))).toHaveLength(1);
});

it('asks again under the new unit when its ident is deleted and claimed mid-read', async () => {
  const first = await addUnit({ name: 'first', ident: 'race-dr', plate: '', model: '' });
  if (!first) throw new Error('the unit was not made');
  const arm = pauseBefore(unitLane(first.id));

  const sending = ingestBatch(batchOf('race-dr'));
  let settled = false;
  void sending.then(() => {
    settled = true;
  });
  await arm.hit;

  await removeUnit(first.id);
  const second = await addUnit({ name: 'second', ident: 'race-dr', plate: '', model: '' });
  if (!second) throw new Error('the unit was not made again');
  const held = await holdLane(second.id);
  arm.release();
  await tick();
  expect(settled).toBe(false);

  held.free();
  await held.turn;
  expect(await sending).toMatchObject({ positions: 1, unknownIdents: [] });
  expect(
    (await db.select().from(telemetry).where(eq(telemetry.ident, 'race-dr'))).length,
  ).toBeGreaterThan(0);
});

it('holds a rekey until a batch of its unit ident has finished feeding the unit', async () => {
  const made = await addUnit({ name: 'holding', ident: 'race-hold', plate: '', model: '' });
  if (!made) throw new Error('the unit was not made');
  const arm = pauseInside(unitLane(made.id));

  const sending = ingestBatch(batchOf('race-hold'));
  await arm.hit;
  let moved: unknown;
  const changing = changeUnit(made.id, { ident: 'race-hold-2' }).then((row) => {
    moved = row;
    return row;
  });
  await tick();
  expect(moved).toBeUndefined();

  arm.release();
  expect(await sending).toMatchObject({ positions: 1, unknownIdents: [] });
  expect(await changing).toMatchObject({ ident: 'race-hold-2' });
  expect(await db.select().from(vehicle).where(eq(vehicle.id, made.id))).toHaveLength(1);
});
