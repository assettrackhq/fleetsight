// Ident ownership cannot change under a batch that already read it: a rekey, a restore, a removal
// and a claim all hold the same unit and ident lanes, so the batch either takes its turn before the
// change or asks again with the lanes of the unit the ident now belongs to.
import type { IngestBatch, IngestPosition } from '@routly/contract';
import { expect, it, vi } from 'vitest';

type Match = (keys: string[]) => boolean;
type Arm = { match: Match; hit: () => void; gate: Promise<void> };

/// Pauses the next `serially` call matching `match` either before it asks for its lanes (the window
/// between an owner read and taking the turn) or inside the work, holding the lanes.
let before: Arm | undefined;
let inside: Arm | undefined;

vi.mock('../../adapters/engine/lanes.js', async (original) => {
  const real = await original<typeof import('../../adapters/engine/lanes.js')>();
  return {
    ...real,
    serially: <T>(lanes: string | string[], work: () => Promise<T>): Promise<T> => {
      const keys = Array.isArray(lanes) ? lanes : [lanes];
      const stopBefore = before && before.match(keys) ? before : undefined;
      if (stopBefore) {
        before = undefined;
        stopBefore.hit();
        return stopBefore.gate.then(() => real.serially(lanes, work));
      }
      const stopInside = inside && inside.match(keys) ? inside : undefined;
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
const { identLane, serially, unitLane, waitingKeys } = await import(
  '../../adapters/engine/index.js'
);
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

const names =
  (key: string): Match =>
  (keys) =>
    keys.includes(key);
const only =
  (key: string): Match =>
  (keys) =>
    keys.length === 1 && keys[0] === key;

function pauseBefore(match: Match) {
  let paused = () => {};
  const hit = new Promise<void>((done) => (paused = done));
  let release = () => {};
  const gate = new Promise<void>((done) => (release = done));
  before = { match, hit: () => paused(), gate };
  return { hit, release };
}

function pauseInside(match: Match) {
  let paused = () => {};
  const hit = new Promise<void>((done) => (paused = done));
  let release = () => {};
  const gate = new Promise<void>((done) => (release = done));
  inside = { match, hit: () => paused(), gate };
  return { hit, release };
}

/// Holds a lane until `free` is called, to watch a turn queue there instead of running.
async function holdLane(lane: string) {
  let free = () => {};
  const turn = serially(lane, () => new Promise<void>((done) => (free = done)));
  await tick();
  return { free, turn };
}

/// Resolves once a waiting turn asks for `lane`.
async function waitingOn(lane: string) {
  for (let tries = 0; tries < 200; tries++) {
    if (waitingKeys().includes(lane)) return;
    await tick();
  }
  throw new Error(`no turn waited on ${lane}`);
}

it('takes the new unit lane when a rekey gives an unknown ident a unit mid-read', async () => {
  const made = await addUnit({ name: 'rekeyed', ident: 'race-rk-old', plate: '', model: '' });
  if (!made) throw new Error('the unit was not made');
  const arm = pauseBefore(names(identLane('race-rk-new')));

  const sending = ingestBatch(batchOf('race-rk-new'));
  let settled = false;
  void sending.then(() => {
    settled = true;
  });
  await arm.hit;

  const moved = await changeUnit(made.id, { ident: 'race-rk-new' });
  expect(moved).toMatchObject({ ident: 'race-rk-new' });
  const held = await holdLane(unitLane(made.id));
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

  const arm = pauseBefore(names(identLane('race-rs')));
  const sending = ingestBatch(batchOf('race-rs'));
  let settled = false;
  void sending.then(() => {
    settled = true;
  });
  await arm.hit;

  const back = await restoreFromTrash(item.id);
  expect(back && 'item' in back).toBe(true);
  const held = await holdLane(unitLane(made.id));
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
  const arm = pauseBefore(names(unitLane(first.id)));

  const sending = ingestBatch(batchOf('race-dr'));
  let settled = false;
  void sending.then(() => {
    settled = true;
  });
  await arm.hit;

  await removeUnit(first.id);
  const second = await addUnit({ name: 'second', ident: 'race-dr', plate: '', model: '' });
  if (!second) throw new Error('the unit was not made again');
  const held = await holdLane(unitLane(second.id));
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
  const arm = pauseInside(names(unitLane(made.id)));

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

it('takes the restored ident lane when a removal read the unit as absent before a restore', async () => {
  await db.insert(vehicle).values({ id: 'v-rest-del', ident: 'id-rest-del', name: 'Deleted' });
  await removeUnit('v-rest-del');
  const item = (await trashPage()).items.find((one) => one.recordId === 'v-rest-del');
  if (!item) throw new Error('the unit is not in the trash');
  const arm = pauseBefore(only(unitLane('v-rest-del')));

  const deleting = removeUnit('v-rest-del');
  let settled = false;
  void deleting.then(() => {
    settled = true;
  });
  await arm.hit;

  const back = await restoreFromTrash(item.id);
  expect(back && 'item' in back).toBe(true);
  const held = await holdLane(identLane('id-rest-del'));
  arm.release();
  await waitingOn(identLane('id-rest-del'));
  expect(settled).toBe(false);
  expect(await db.select().from(vehicle).where(eq(vehicle.id, 'v-rest-del'))).toHaveLength(1);

  held.free();
  await held.turn;
  await deleting;
  expect(await db.select().from(vehicle).where(eq(vehicle.id, 'v-rest-del'))).toEqual([]);
});

it('takes the restored ident lane when a change read the unit as absent before a restore', async () => {
  await db.insert(vehicle).values({ id: 'v-rest-chg', ident: 'id-rest-chg', name: 'Before' });
  await removeUnit('v-rest-chg');
  const item = (await trashPage()).items.find((one) => one.recordId === 'v-rest-chg');
  if (!item) throw new Error('the unit is not in the trash');
  const arm = pauseBefore(only(unitLane('v-rest-chg')));

  const changing = changeUnit('v-rest-chg', { name: 'After' });
  let settled = false;
  void changing.then(() => {
    settled = true;
  });
  await arm.hit;

  const back = await restoreFromTrash(item.id);
  expect(back && 'item' in back).toBe(true);
  const held = await holdLane(identLane('id-rest-chg'));
  arm.release();
  await waitingOn(identLane('id-rest-chg'));
  expect(settled).toBe(false);
  expect((await db.select().from(vehicle).where(eq(vehicle.id, 'v-rest-chg')))[0]?.name).toBe(
    'Before',
  );

  held.free();
  await held.turn;
  expect(await changing).toMatchObject({ id: 'v-rest-chg', name: 'After' });
});

it('takes the lane of the ident a protocol change moves the unit to', async () => {
  await db.insert(vehicle).values({
    id: 'v-proto',
    ident: '001234567890123456',
    name: 'Proto',
  });
  const arm = pauseBefore(names(unitLane('v-proto')));
  let changed: unknown;
  const changing = changeUnit('v-proto', { ident: '0012345678' }).then((row) => {
    changed = row;
    return row;
  });
  await arm.hit;

  /// The gateway's session opening sets the unit's detected protocol between the change's read
  /// and its lanes: the destination ident is now read for JT/T 808 and loses its leading zeros.
  const opened = await ingestBatch({
    gateway: 'ownership-test',
    sentAt: at,
    log: [{ ident: '001234567890123456', at, event: 'session.opened', protocol: 'jt808' }],
  } satisfies IngestBatch);
  expect(opened.positions).toBe(0);
  expect((await db.select().from(vehicle).where(eq(vehicle.id, 'v-proto')))[0]?.protocol).toBe(
    'jt808',
  );

  const held = await holdLane(identLane('12345678'));
  arm.release();
  await waitingOn(identLane('12345678'));
  expect(changed).toBeUndefined();

  held.free();
  await held.turn;
  expect(await changing).toMatchObject({ id: 'v-proto', ident: '12345678' });
});
