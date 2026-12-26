// What a unit read at a moment between its messages, for an alert's filters: its speed and position
// at the fix nearest that time, and its sensors as its last message at or before it read them.
import { eq } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { vehicle } from '../../db/schema.js';
import type { StateAt } from '../alerts/index.js';
import {
  compileSet,
  evaluateFrom,
  feeding,
  historyStart,
  type SensorDefs,
  sensorsOf,
} from '../sensors/index.js';
import { ALWAYS } from './along.js';
import { usesCaptured } from './capturedInputs.js';
import { inputsFor, needs as parametersOf, readRows, readsNoPrev } from './lookBack.js';
import { readMoments } from './momentPages.js';
import { lastReported, runSpan } from './seed.js';
import { alertReadings, askedOf, derivedOf } from './sensorReadings.js';

/// A unit's read at a moment, with its sensors read from `defs` when the batch already read them.
export function stateAtWith(defs?: SensorDefs): StateAt {
  return async (vehicleId, at, refs, fix) => {
    const [unit] = await db
      .select({ ident: vehicle.ident, protocol: vehicle.protocol })
      .from(vehicle)
      .where(eq(vehicle.id, vehicleId));
    if (!unit) return {};
    const { ident } = unit;
    const just = (ms: number) => [{ ident, bound: new Date(at.getTime() + ms) }];
    const out: Record<string, number | string | null> = {};
    if (fix) {
      const [before, after] = await Promise.all([
        readRows(just(1), 1, false, true),
        readRows(just(-1), 1, true, true),
      ]);
      const off = (row: { at: Date }) => Math.abs(row.at.getTime() - at.getTime());
      const near = [before.get(ident)?.[0], after.get(ident)?.[0]]
        .filter((row) => row !== undefined)
        .sort((a, b) => off(a) - off(b))[0];
      out.speed = near?.speedKmh ?? null;
      out.lat = near?.lat ?? null;
      out.lon = near?.lon ?? null;
    }
    if (refs.length === 0) return out;

    const all = defs
      ? (defs.get(vehicleId) ?? [])
      : ((await sensorsOf([vehicleId])).get(vehicleId) ?? []);
    const asked = askedOf(all, refs);
    const fed = [
      ...feeding(
        all,
        [],
        asked.map((a) => a.def.id),
      ),
      ...derivedOf(
        asked,
        all.map((d) => d.name),
      ),
    ];
    const set = compileSet(fed);
    const captured = unit.protocol === 'n9m' && !('error' in set) && usesCaptured(set);
    const rows =
      (await readMoments([{ ident, before: new Date(at.getTime() + 1), captured }], 1)).get(
        ident,
      ) ?? [];
    // A stored set that does not compile cannot come through the API; it reads nothing.
    if (fed.length === 0 || 'error' in set || rows.length === 0)
      return { ...out, ...alertReadings(asked, undefined) };
    const [inputs = []] = await inputsFor([{ ident, set, rows, captured, merged: captured }]);
    const { values } = await runSpan(ident, set, inputs, { bounded: true, captured });
    const inputKeys = inputs[0]?.keys;
    const missing = captured
      ? new Set(
          asked.flatMap(({ def }) =>
            inputKeys !== undefined &&
            inputKeys !== null &&
            parametersOf(set, def).some(
              (key) =>
                !inputKeys.has(key) ||
                (ALWAYS.includes(key as (typeof ALWAYS)[number]) && inputs[0]?.params[key] == null),
            )
              ? [`s:${def.id}`]
              : [],
          ),
        )
      : new Set<string>();
    if (missing.size > 0) {
      // An event's own fields win, but each field it did not carry reads the last message that did
      // carry it for this unit. Re-evaluate with both so a composite cannot mistake missing for zero.
      // Telemetry at the event's own millisecond precedes the event in the replay order.
      const reported = await lastReported(ident, set, at, missing, true, true, true);
      const filled = inputs.map((one) => {
        if (one.keys === null) return one;
        const params = { ...one.params };
        for (const key of set.parameters)
          if (!one.keys.has(key) && reported.reported.has(key))
            params[key] = reported.reported.get(key) as string | number | boolean;
        return { ...one, params, keys: new Set([...one.keys, ...reported.reported.keys()]) };
      });
      const [read] = evaluateFrom(set, filled, historyStart()).values;
      const completed = new Map(values[0]);
      for (const def of set.order)
        if (readsNoPrev(set, def)) completed.set(def.id, read?.get(def.id) ?? null);
      return { ...out, ...alertReadings(asked, completed) };
    }
    return { ...out, ...alertReadings(asked, values[0]) };
  };
}

export const stateAt: StateAt = stateAtWith();
