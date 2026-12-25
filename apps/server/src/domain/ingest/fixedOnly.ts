// Whether a latest-value walk may read only telemetry rows with a device's own fix.
import type { SensorDef } from '@routly/contract';
import { type CompiledSet, evaluateAlong } from '../sensors/index.js';
import { FIXED } from './along.js';

/** Every parameter a sensor's value can come from: its formula's, and those of what it reads. */
export function needs(set: CompiledSet, def: SensorDef, seen = new Set<string>()): string[] {
  if (seen.has(def.id)) return [];
  seen.add(def.id);
  const refs = set.formulas.get(def.id)?.references;
  const read = [...(refs?.sensors ?? []), ...(refs?.previous ?? [])]
    .map((n) => set.byName.get(n.toLowerCase()))
    .concat(def.validator ? [set.byId.get(def.validator.sensorId)] : []);
  return [...(refs?.parameters ?? []), ...read.flatMap((d) => (d ? needs(set, d, seen) : []))];
}

/** Whether the sensor reads null on a message that carries no key at all. */
export function nullBare(set: CompiledSet, def: SensorDef): boolean {
  const bare = evaluateAlong(set, [{ at: new Date(0), params: {}, keys: new Set() }]);
  return (bare[0]?.get(def.id) ?? null) === null;
}

/** Whether the sensor, and every sensor it reads, reads no earlier message. */
export function readsNoPrev(set: CompiledSet, def: SensorDef): boolean {
  const seen = new Set<string>();
  const stack = [def];
  for (let d = stack.pop(); d; d = stack.pop()) {
    if (seen.has(d.id)) continue;
    seen.add(d.id);
    const f = set.formulas.get(d.id);
    if (!f || f.references.previous.length > 0 || /\bprev\s*\(/.test(f.source)) return false;
    for (const n of f.references.sensors) {
      const r = set.byName.get(n.toLowerCase());
      if (r) stack.push(r);
    }
    const v = d.validator ? set.byId.get(d.validator.sensorId) : undefined;
    if (v) stack.push(v);
  }
  return true;
}

/** A sensor whose every parameter comes from a fix, that reads no earlier message, and that is null
 * when none of its parameters is carried: every message without a fix gives it null, so skipping
 * them to the newest message with one finds the same value.
 */
export function fromFixOnly(set: CompiledSet, def: SensorDef): boolean {
  const p = needs(set, def);
  if (p.length === 0 || !p.every((k) => FIXED.includes(k))) return false;
  return readsNoPrev(set, def) && nullBare(set, def);
}
