// A unit given another device ID or protocol. The ID is the unit's key in every table a device
// writes, so the unit's history moves with it: its track, sensors, alarms, clips and SIM traffic
// stay the unit's instead of being left under an ID nothing claims any more.
import { DEVICE_KINDS, type DeviceProtocol, deviceIdOf } from '@fleetsight/contract';
import { eq } from 'drizzle-orm';
import { columns, type Tx } from '../../db/client.js';
import {
  dataUsage,
  event,
  media,
  paramKeys,
  recording,
  sensorChange,
  telemetry,
  vehicle,
} from '../../db/schema.js';
import { lockKey } from '../core/index.js';
import type { UnitPatch } from './vehicles.js';

/// What the patch sets once its ID is read for its protocol; or why it cannot; or that the ID is
/// another unit's; or nothing when there is no such unit.
export type Rekeyed = { set: UnitPatch } | { error: string } | 'taken' | undefined;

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
  const read = protocol ? deviceIdOf(protocol, typed) : { ident: typed.trim() };
  if ('error' in read) return { error: read.error };
  if (!read.ident) return { error: 'a unit needs a device number' };
  const set: UnitPatch = { ...patch, ident: read.ident };
  // A tracker carries no camera, whatever the patch said; a device made a camera gets the two
  // channels a new camera gets, unless the patch counts them.
  if (patch.expectedProtocol && !DEVICE_KINDS[patch.expectedProtocol].camera)
    set.cameraChannels = null;
  else if (
    patch.expectedProtocol &&
    patch.cameraChannels === undefined &&
    unit.cameraChannels === null
  )
    set.cameraChannels = 2;
  if (read.ident === unit.ident) return { set };

  await lockKey(`unit-ident:${read.ident}`);
  // The ident is unique across organisations: this read cannot see another's unit, the update can.
  const [held] = await tx
    .select({ id: vehicle.id })
    .from(vehicle)
    .where(eq(vehicle.ident, read.ident));
  if (held) return 'taken';
  await moveHistory(tx, unit.ident, read.ident);
  return { set };
}

/// Every row a device wrote under `from`, now under `to`.
async function moveHistory(tx: Tx, from: string, to: string): Promise<void> {
  for (const table of [telemetry, paramKeys, sensorChange, event, recording, media, dataUsage])
    await tx.update(table).set({ ident: to }).where(eq(table.ident, from));
}
