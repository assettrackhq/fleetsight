// What a fix's rawData gains for the sensors an alert reads, and the change it asks for.
import { DIGITAL_TYPES, type SensorDef, type SensorType, SINGLE_TYPES } from '@routly/contract';
import { changeKey, sensorKey } from '../../adapters/engine/index.js';
import type { Input, SensorValue } from '../sensors/index.js';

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

/// The parameters an N9M recorder sends only when an alarm starts and ends.
const HELD_FORMULAS = new Set([
  'gnss.failure.alarm',
  'video.loss.alarm',
  'video.blind.alarm',
  'low.voltage.alarm',
  'emergency.alarm',
  'storage.media.malfunction',
]);

const held = (def: SensorDef) => HELD_FORMULAS.has(def.formula.trim());

export const heldId = (def: SensorDef) => `held:${def.id}`;

/// A held sensor's value: what it read now, or its last reported value when it read nothing.
export const heldOf = (def: SensorDef): SensorDef => ({
  ...def,
  id: heldId(def),
  name: `held:${def.name}`,
  type: DIGITAL_TYPES.includes(def.type as SensorType) ? 'customDigital' : 'custom',
  formula: `$[${def.name}] ?? prev($[${def.name}])`,
  calibration: [],
  min: null,
  max: null,
  validator: null,
  digital: null,
  intervals: [],
  unavailable: null,
  channel: null,
});

/// Whether the span carries the parameter of a held alarm an alert asks for.
export function carriesHeld(asked: Asked[], inputs: Input[]): boolean {
  const names = new Set(asked.filter(({ def }) => held(def)).map(({ def }) => def.formula.trim()));
  if (names.size === 0) return false;
  return inputs.some(({ params, keys }) =>
    [...names].some((name) => (keys === null || keys.has(name)) && (params[name] ?? null) !== null),
  );
}

/// The derived sensors an asked set needs: each change, and each held alarm, once per sensor.
export function derivedOf(asked: Asked[]): SensorDef[] {
  const out = new Map<string, SensorDef>();
  for (const { def, changed } of asked) {
    if (changed) out.set(changeId(def), changeOf(def));
    if (held(def)) out.set(heldId(def), heldOf(def));
  }
  return [...out.values()];
}

/// What a fix's `rawData` gains: each asked sensor's value, and its change where asked.
export const alertReadings = (asked: Asked[], values: Values | undefined) =>
  Object.fromEntries(
    asked.flatMap(({ ref, def, changed }) => [
      [sensorKey(ref), values?.get(held(def) ? heldId(def) : def.id) ?? null],
      ...(changed ? [[changeKey(ref), values?.get(changeId(def)) ?? null]] : []),
    ]),
  );
