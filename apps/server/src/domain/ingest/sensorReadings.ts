// What a fix's rawData gains for the sensors an alert reads, and the change it asks for.
import { type SensorDef, type SensorType, SINGLE_TYPES } from '@routly/contract';
import { changeKey, sensorKey } from '../../adapters/engine/index.js';
import type { SensorValue } from '../sensors/index.js';

type Values = Map<string, SensorValue>;

/// A sensor an alert reads on this unit, and whether it asks for its change.
export type Asked = { ref: string; def: SensorDef; changed: boolean };

/// The sensor an alert names: by its name, or by a type the unit holds one of. A name with `]` in
/// it cannot be written as `$[name]` and is left unread rather than break the unit's set.
export function askedOf(defs: SensorDef[], refs: { ref: string; changed: boolean }[]): Asked[] {
  return refs.flatMap(({ ref, changed }) => {
    const def =
      defs.find((d) => d.name === ref) ??
      (SINGLE_TYPES.includes(ref as SensorType) ? defs.find((d) => d.type === ref) : undefined);
    return def && !def.name.includes(']') ? [{ ref, def, changed }] : [];
  });
}

export const changeId = (def: SensorDef) => `change:${def.id}`;

/// A sensor's change since the last message it had a value on, as one more sensor of the set.
export const changeOf = (def: SensorDef): SensorDef => ({
  ...def,
  id: changeId(def),
  name: `change:${def.name}`,
  type: 'custom',
  formula: `$[${def.name}] - prev($[${def.name}])`,
  calibration: [],
  min: null,
  max: null,
  validator: null,
  digital: null,
  intervals: [],
  unavailable: null,
  channel: null,
});

/// What a fix's `rawData` gains: each asked sensor's value, and its change where asked.
export const alertReadings = (asked: Asked[], values: Values | undefined) =>
  Object.fromEntries(
    asked.flatMap(({ ref, def, changed }) => [
      [sensorKey(ref), values?.get(def.id) ?? null],
      ...(changed ? [[changeKey(ref), values?.get(changeId(def)) ?? null]] : []),
    ]),
  );
