// What of a unit's sensors the interval engine and camera status read: the Ignition, Mileage,
// Storage and Lens covered sensors and every sensor their values come from. A write that changes
// one of them is what reaches the engine and the unit's row.

import type { SensorDef } from '@routly/contract';
import { eq } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { vehicle } from '../../db/schema.js';
import { failed } from '../../infra/log.js';
import { readsOf } from './compile.js';

/// The types the engine reads, each a single type a unit holds one of.
export const ENGINE_TYPES = ['ignition', 'mileage'] as const;

/// The types camera status reads, kept on the unit by the live feed.
export const CAMERA_TYPES = ['storage', 'lensCovered'] as const;

/** The sensors of these types or ids and every sensor they read, directly or through others. */
export function feeding(
  defs: SensorDef[],
  types: readonly string[],
  ids: readonly string[] = [],
): SensorDef[] {
  const reads = readsOf(defs);
  const seen = new Set<string>();
  const stack = defs.filter((d) => types.includes(d.type) || ids.includes(d.id)).map((d) => d.id);
  for (let id = stack.pop(); id !== undefined; id = stack.pop()) {
    if (seen.has(id)) continue;
    seen.add(id);
    stack.push(...(reads.get(id) ?? []));
  }
  return defs.filter((d) => seen.has(d.id));
}

/// Everything that decides the value of the sensor of `type`, without ids, which a detach or a
/// template's copy changes, or what only the display reads. Formulas read the others by name, and
/// the sensor itself has a name nothing else needs.
function readOf(defs: SensorDef[], type: string): string {
  const fed = feeding(defs, [type]);
  const nameOf = (d: SensorDef | undefined) => (!d || d.type === type ? '' : d.name.toLowerCase());
  const byId = new Map(fed.map((d) => [d.id, d]));
  return JSON.stringify(
    fed
      .map((d) => ({
        name: nameOf(d),
        type: d.type,
        formula: d.formula,
        calibration: d.calibration,
        min: d.min,
        max: d.max,
        unavailable: d.unavailable,
        channel: d.channel,
        /// A Storage sensor's words are its card state. Rebuilt, so the key order jsonb reads them
        /// back in cannot make two equal sets differ.
        digital:
          d.type === 'storage' && d.digital
            ? (['on', 'off'] as const).map((k) => [d.digital?.[k].word, d.digital?.[k].tone])
            : null,
        validator: d.validator && {
          mode: d.validator.mode,
          of: nameOf(byId.get(d.validator.sensorId)),
        },
      }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  );
}

/** Whether the unit's sensor of `type` reads anything differently in `after` than in `before`. */
export const sensorsChanged = (before: SensorDef[], after: SensorDef[], type = 'ignition') =>
  readOf(before, type) !== readOf(after, type);

export interface SetChange {
  vehicleId: string;
  before: SensorDef[];
  after: SensorDef[];
}

/**
 * What a committed sensor write owes the engine. A changed Ignition sensor recomputes the unit from
 * every stored message; a changed Mileage sensor drops the reading the unit showed, so its odometer
 * reads the new one from its next message on, and stored counters stay as they were. A changed
 * Storage or Lens covered sensor drops what camera status read the same way. In the
 * engine's queue, which a write's transaction cannot wait on: a recompute under way rewrites its
 * row from what it read. A failure leaves the write saved, so it is logged, not answered.
 */
export async function afterSensors(changes: SetChange[]): Promise<void> {
  for (const { vehicleId, before, after } of changes) {
    const ignition = sensorsChanged(before, after, 'ignition');
    const mileage = sensorsChanged(before, after, 'mileage');
    const storage = sensorsChanged(before, after, 'storage');
    const lens = sensorsChanged(before, after, 'lensCovered');
    if (!ignition && !mileage && !storage && !lens) continue;
    const has = (type: string) => after.some((d) => d.type === type);
    const dropped = {
      ...(mileage ? { mileageKm: null } : {}),
      ...(storage
        ? { sensorSd: has('storage') ? ('unknown' as const) : null, sensorSdSince: null }
        : {}),
      ...(lens ? { sensorCovered: has('lensCovered') ? {} : null } : {}),
    };
    // Loaded here: the adapter reads sensors through the ingest module, which reads this one.
    const { requestReplay, serially, unitLane } = await import('../../adapters/engine/index.js');
    await serially(unitLane(vehicleId), async () => {
      // A configuration change: a camera alert's episode open under the readings dropped here gets
      // no end, and one the camera's notices now stand for gets no start.
      if (Object.keys(dropped).length > 0)
        await db.update(vehicle).set(dropped).where(eq(vehicle.id, vehicleId));
      if (ignition) await requestReplay(vehicleId, new Date(0));
    }).catch((err: unknown) =>
      failed('a sensor change not passed to the engine', err, { vehicleId }),
    );
  }
}
