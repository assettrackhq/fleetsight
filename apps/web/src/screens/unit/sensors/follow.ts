// What putting a unit on a template does to its own sensors, worked out before asking: the server
// decides, and the console names what it will remove in the confirm.

import {
  entriesLeftOut,
  type SensorDef,
  type SensorTemplate,
  type SensorType,
  SINGLE_TYPES,
  templateSensors,
} from '@routly/contract';

const single = (s: Pick<SensorDef, 'type'>) => SINGLE_TYPES.includes(s.type as SensorType);

/**
 * The names of the unit's own sensors, system ones aside, that the template's take the place of: by
 * name, case aside, or by a type a unit holds one of, save the one `entriesLeftOut` keeps. The
 * template followed now is left anyway.
 */
export function clashes(defs: SensorDef[], template: SensorTemplate): string[] {
  const clash = clashOf(defs, template);
  return defs.filter((o) => o.type !== 'system' && !o.template && clash(o)).map((o) => o.name);
}

/**
 * The names of the sensors of the template followed now that stay as the unit's own on moving to
 * this one: the server makes every one own first, then removes those this template's clash with.
 */
export function kept(defs: SensorDef[], template: SensorTemplate): string[] {
  const clash = clashOf(defs, template);
  return defs.filter((o) => o.template && !clash(o)).map((o) => o.name);
}

function clashOf(defs: SensorDef[], template: SensorTemplate) {
  const incoming = templateSensors(template, { detached: entriesLeftOut(template, defs) });
  const folded = (s: SensorDef) => s.name.toLowerCase();
  return (o: SensorDef) =>
    incoming.some((t) => folded(t) === folded(o) || (single(o) && t.type === o.type));
}
