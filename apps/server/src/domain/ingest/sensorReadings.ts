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
export const heldOf = (def: SensorDef, name = `held:${def.name}`): SensorDef => ({
  ...def,
  id: heldId(def),
  name,
  type: 'custom',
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

/// Whether a message carries a held alarm parameter, present and not null.
export function carriesHeld(params: Readonly<Record<string, unknown>> | undefined): boolean {
  return (
    params !== undefined &&
    [...HELD_FORMULAS].some((name) => params[name] !== null && params[name] !== undefined)
  );
}

/// A name free in the unit's set, as compileSet compares names ignoring case.
function freeName(base: string, taken: Set<string>): string {
  let name = base;
  for (let n = 2; taken.has(name.toLowerCase()); n += 1) name = `${base} ${n}`;
  taken.add(name.toLowerCase());
  return name;
}

/// The derived sensors an asked set needs: each change, and each held alarm, once per sensor.
export function derivedOf(asked: Asked[], names: readonly string[]): SensorDef[] {
  const taken = new Set(names.map((name) => name.toLowerCase()));
  const out = new Map<string, SensorDef>();
  for (const { def, changed } of asked) {
    if (changed && !out.has(changeId(def))) {
      const made = changeOf(def);
      out.set(made.id, made);
      taken.add(made.name.toLowerCase());
    }
    if (held(def) && !out.has(heldId(def))) {
      const made = heldOf(def, freeName(`held:${def.name}`, taken));
      out.set(made.id, made);
    }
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
