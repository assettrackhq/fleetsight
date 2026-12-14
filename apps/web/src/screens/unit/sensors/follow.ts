// What putting a unit on a template does to its own sensors, worked out before asking: the server
// decides, and the console names what it will remove in the confirm.

import {
  type SensorDef,
  type SensorTemplate,
  type SensorType,
  SINGLE_TYPES,
  templateSensors,
} from '@fleetsight-core/contract';

const single = (s: Pick<SensorDef, 'type'>) => SINGLE_TYPES.includes(s.type as SensorType);

/**
 * The names of the unit's own sensors, system ones aside, that the template's take the place of: by
 * name, case aside, or by a type a unit holds one of. The template followed now is left anyway.
 */
export function clashes(defs: SensorDef[], template: SensorTemplate): string[] {
  const incoming = templateSensors(template, { detached: [] });
  const folded = (s: SensorDef) => s.name.toLowerCase();
  return defs
    .filter((o) => o.type !== 'system' && !o.template)
    .filter((o) =>
      incoming.some((t) => folded(t) === folded(o) || (single(o) && t.type === o.type)),
    )
    .map((o) => o.name);
}
