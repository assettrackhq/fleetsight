// A unit given another device ID or protocol. The ID is the unit's key in every table a device
// writes, so the unit's history moves with it: its track, sensors, alarms, clips and SIM traffic
// stay the unit's instead of being left under an ID nothing claims any more.
import { DEVICE_KINDS, type DeviceProtocol, deviceIdOf, isDeviceProtocol } from '@routly/contract';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { identLane, serially, unitLane } from '../../adapters/engine/index.js';
import { columns, db, type Tx } from '../../db/client.js';
import {
  dataUsage,
  event,
  media,
  paramKeys,
  recording,
  sensorChange,
  telemetry,
  type Vehicle,
  vehicle,
} from '../../db/schema.js';
import { lockKey } from '../core/index.js';
import type { UnitPatch } from './vehicles.js';

/// What the patch sets once its ID is read for its protocol; or why it cannot; or that the ID is
/// another unit's; or nothing when there is no such unit.
export type Rekeyed = { set: UnitPatch } | { error: string } | 'taken' | undefined;

/// What a new camera is given when nobody counts its channels.
const NEW_CAMERA = 2;
const isTracker = (protocol: string | null | undefined) =>
  isDeviceProtocol(protocol) && !DEVICE_KINDS[protocol].camera;

/// The cameras of a unit being added: none on a tracker, whatever was asked.
export const camerasOfNew = (
  protocol: string | null | undefined,
  asked: number | null | undefined,
): number | null => (isTracker(protocol) ? null : asked === undefined ? NEW_CAMERA : asked);

/**
 * The cameras a unit has once a patch is applied. A tracker has none, whatever the patch counts, and
 * a unit whose device was heard to be one stays without until its type changes. A tracker made a
 * camera gets what a new camera gets; a camera somebody set to none keeps none.
 */
export function camerasAfter(
  unit: Pick<Vehicle, 'protocol' | 'expectedProtocol' | 'cameraChannels'>,
  patch: Pick<UnitPatch, 'expectedProtocol' | 'cameraChannels'>,
): number | null {
  const { cameraChannels: had, protocol: heard, expectedProtocol: typed } = unit;
  const to = patch.expectedProtocol;
  const changes = to !== undefined && to !== typed;
  const tracker = changes
    ? isTracker(to)
    : isTracker(typed ?? heard) || (isTracker(heard) && had === null);
  if (tracker) return null;
  if (patch.cameraChannels !== undefined) return patch.cameraChannels;
  return changes && had === null && (isTracker(typed) || isTracker(heard)) ? NEW_CAMERA : had;
}

const identFor = (protocol: DeviceProtocol | null, typed: string) =>
  protocol ? deviceIdOf(protocol, typed) : { ident: typed.trim() };

const destination = (
  unit: { ident: string; protocol?: string | null; expectedProtocol?: string | null },
  patch: UnitPatch,
): string | undefined => {
  if (patch.ident === undefined && patch.expectedProtocol === undefined) return undefined;
  const protocol = (patch.expectedProtocol ??
    unit.expectedProtocol ??
    unit.protocol ??
    null) as DeviceProtocol | null;
  const read = identFor(protocol, patch.ident ?? unit.ident);
  return 'error' in read || !read.ident ? undefined : read.ident;
};

type Snapshot = {
  ident: string;
  protocol: string | null;
  expectedProtocol: string | null;
};

async function unitNow(id: string): Promise<Snapshot | undefined> {
  const [row] = await db
    .select({
      ident: vehicle.ident,
      protocol: vehicle.protocol,
      expectedProtocol: vehicle.expectedProtocol,
    })
    .from(vehicle)
    .where(eq(vehicle.id, id));
  return row;
}

/// Runs `work` holding the unit's own lane and the lanes of every ident the work can touch: the
/// ident a unit has now, and the ident a rekey patch would move it to. Every path that gives, moves,
/// removes or restores an ident holds the same lanes. A unit absent when read is held under its own
/// lane and read again: a restore that recreated it in between holds its ident's lane, so the loop
/// retries under those lanes rather than mutating the unit without them. Inside the lanes the row
/// is read again, and everything the lanes were chosen from — the ident, and for a patch the
/// detected and expected protocols its destination is derived from — must still hold.
async function onLanes<T>(
  id: string,
  patch: UnitPatch | undefined,
  work: () => Promise<T>,
): Promise<T> {
  for (;;) {
    const unit = await unitNow(id);
    if (!unit) {
      const got = await serially(unitLane(id), async () => {
        if (await unitNow(id)) return { retry: true as const };
        return { value: await work() };
      });
      if ('retry' in got) continue;
      return got.value;
    }
    const lanes = [unitLane(id), identLane(unit.ident)];
    const to = patch ? destination(unit, patch) : undefined;
    if (to && to !== unit.ident) lanes.push(identLane(to));
    const got = await serially(lanes, async () => {
      const now = await unitNow(id);
      const still =
        now !== undefined &&
        now.ident === unit.ident &&
        (!patch ||
          (now.protocol === unit.protocol && now.expectedProtocol === unit.expectedProtocol));
      if (!still) return { retry: true as const };
      return { value: await work() };
    });
    if ('retry' in got) continue;
    return got.value;
  }
}

/// Runs `work` holding the unit's own lane and the lane of the ident it has now.
export const onUnitLane = <T>(id: string, work: () => Promise<T>): Promise<T> =>
  onLanes(id, undefined, work);

/// Runs `work` holding the unit's own lane, the lane of the ident it has now and the lane of the
/// ident a patch would move it to.
export const onChanged = <T>(id: string, patch: UnitPatch, work: () => Promise<T>): Promise<T> =>
  onLanes(id, patch, work);

export async function rekeyed(tx: Tx, id: string, patch: UnitPatch): Promise<Rekeyed> {
  const [unit] = await tx
    .select(columns(vehicle))
    .from(vehicle)
    .where(eq(vehicle.id, id))
    .for('update');
  if (!unit) return undefined;
  const protocol: DeviceProtocol | null =
    patch.expectedProtocol ?? unit.expectedProtocol ?? unit.protocol ?? null;
  const typed = patch.ident ?? unit.ident;
  const read = identFor(protocol, typed);
  if ('error' in read) return { error: read.error };
  if (!read.ident) return { error: 'a unit needs a device number' };
  const set: UnitPatch = { ...patch, ident: read.ident };
  if (read.ident === unit.ident) return { set };

  await lockKey(`unit-ident:${read.ident}`);
  // The ident is unique across organisations: this read cannot see another's unit, the update can.
  const [held] = await tx
    .select({ id: vehicle.id })
    .from(vehicle)
    .where(eq(vehicle.ident, read.ident));
  if (held) return 'taken';
  await moveHistory(tx, unit.id, unit.ident, read.ident);
  return { set };
}

/// Every row a device wrote under `from`, now under `to`, and what the device sent under `to` before
/// any unit claimed it, now the unit's: the common fix is a mistyped ID whose device already dialled.
/// Rows `to` already holds the same key for (left by a removed unit, or the device itself) win; the
/// old ones are dropped, except SIM traffic, which adds up.
async function moveHistory(tx: Tx, unitId: string, from: string, to: string): Promise<void> {
  await tx.execute(sql`
    update ${dataUsage} t set bytes = t.bytes + o.bytes from ${dataUsage} o
    where o.ident = ${from} and t.ident = ${to} and t.org_id = o.org_id and t.day = o.day`);
  await tx.execute(sql`
    delete from ${dataUsage} o using ${dataUsage} t
    where o.ident = ${from} and t.ident = ${to} and t.org_id = o.org_id and t.day = o.day`);
  // A key set `to` already holds wins, so the messages naming the one about to go are pointed at
  // it first: `keys_id` has no foreign key, and a dangling one reads as a message without keys.
  await tx.execute(sql`
    update ${telemetry} m set keys_id = t.id from ${paramKeys} o, ${paramKeys} t
    where m.ident = ${from} and m.keys_id = o.id
      and o.ident = ${from} and t.ident = ${to} and t.org_id = o.org_id and t.digest = o.digest`);
  await tx.execute(sql`
    delete from ${paramKeys} o using ${paramKeys} t
    where o.ident = ${from} and t.ident = ${to} and t.org_id = o.org_id and t.digest = o.digest`);
  await tx.execute(sql`
    delete from ${telemetry} o using ${telemetry} t
    where o.ident = ${from} and t.ident = ${to} and t.org_id = o.org_id and t.at = o.at`);
  await tx.execute(sql`
    delete from ${sensorChange} o using ${sensorChange} t
    where o.ident = ${from} and t.ident = ${to} and t.org_id = o.org_id and t.key = o.key
      and t.at = o.at`);
  for (const table of [telemetry, paramKeys, sensorChange, event, recording, media, dataUsage])
    await tx.update(table).set({ ident: to }).where(eq(table.ident, from));
  for (const table of [event, media])
    await tx
      .update(table)
      .set({ vehicleId: unitId })
      .where(and(eq(table.ident, to), isNull(table.vehicleId)));
}
