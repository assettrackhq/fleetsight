// A unit following a template: put on one, taken off, and one entry detached. None of these lets a
// reading vanish: a sensor the unit stops following becomes its own, with the same name and fields.

import {
  type SensorDef,
  type SensorType,
  SINGLE_TYPES,
  unitTemplateBody,
} from '@fleetsight-core/contract';
import { eq } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { db } from '../../db/client.js';
import { vehicle } from '../../db/schema.js';
import { newId } from '../../infra/id.js';
import { afterSensors, type SetChange } from './channels.js';
import { defOf, firstIssue, lockUnit, onUnit, type Refusal, refusalOf, rewrite } from './rows.js';
import { loadTemplate } from './templateCheck.js';
import { templateSensors } from './templates.js';

export const NO_TEMPLATE: Refusal = { error: 'no such template' };

/// Every validator that read one of the old ids reads its new one.
const repointed = (defs: SensorDef[], to: Map<string, string>): SensorDef[] =>
  defs.map((d) => {
    const id = d.validator && to.get(d.validator.sensorId);
    return d.validator && id ? { ...d, validator: { ...d.validator, sensorId: id } } : d;
  });

/// These template sensors as the unit's own, each with a new id, and the map from old ids to new.
const copied = (sensors: SensorDef[]) => {
  const to = new Map(sensors.map((s) => [s.id, newId()]));
  const copies = sensors.map((s) => ({ ...s, id: to.get(s.id) as string, template: null }));
  return { copies, to };
};

const folded = (s: SensorDef) => s.name.toLowerCase();
const single = (s: SensorDef) => SINGLE_TYPES.includes(s.type as SensorType);

export interface Followed {
  /// The template the unit followed before, if any.
  left: string | null;
  /// The template it follows now, if any.
  to: string | null;
  /// The names of the own sensors the template's took the place of.
  removed: string[];
}

/**
 * Puts the unit on the template, or with null takes it off. Leaving makes every template sensor the
 * unit's own first; applying then removes the own sensors, system ones aside, that clash with the
 * template's by name or by a single type, and a validator that read one of them reads the template
 * sensor that took its place. The whole set is compiled before anything is written. Null when there
 * is no such unit; `NO_TEMPLATE` when there is no such template.
 */
export async function followTemplate(
  vehicleId: string,
  body: unknown,
): Promise<Followed | Refusal | null> {
  const parsed = unitTemplateBody.safeParse(body);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const { templateId } = parsed.data;
  const changes: SetChange[] = [];
  const followed = await db.transaction(async (tx): Promise<Followed | Refusal | null> => {
    // The template before the unit, the order a template write takes them in.
    const target = templateId === null ? null : await loadTemplate(tx, templateId, 'share');
    if (templateId !== null && !target) return NO_TEMPLATE;
    const locked = await lockUnit(tx, vehicleId);
    if (!locked) return null;
    const left = locked.unit.template?.id ?? null;
    if (!target && left === null) return { left, to: null, removed: [] };

    const { copies, to } = copied(locked.fromTemplate);
    let own = repointed([...copies, ...locked.rows.map(defOf)], to);
    const incoming = target ? templateSensors(target, { detached: [] }) : [];
    const partner = (o: SensorDef) =>
      o.type === 'system'
        ? undefined
        : incoming.find((t) => folded(t) === folded(o) || (single(o) && t.type === o.type));
    const removed = own.filter((o) => partner(o));
    const instead = new Map(removed.map((o) => [o.id, partner(o)?.id as string]));
    own = repointed(
      own.filter((o) => !instead.has(o.id)),
      instead,
    );

    const set = [...incoming, ...own];
    if (set.length > limits.sensors.perUnit)
      return { error: `a unit holds at most ${limits.sensors.perUnit} sensors` };
    const refused = refusalOf(set);
    if (refused) return refused;
    await rewrite(tx, vehicleId, own);
    await tx
      .update(vehicle)
      .set({ sensorTemplateId: target?.id ?? null, sensorDetached: [] })
      .where(eq(vehicle.id, vehicleId));
    changes.push({
      vehicleId,
      before: [...locked.fromTemplate, ...locked.rows.map(defOf)],
      after: set,
    });
    const copiedIds = new Set(to.values());
    return {
      left,
      to: target?.id ?? null,
      removed: removed.filter((o) => !copiedIds.has(o.id)).map((o) => o.name),
    };
  });
  await afterSensors(changes);
  return followed;
}

/** Detaches the entry a template sensor comes from: every sensor of that entry becomes the unit's
 * own, with a new id and the same name, ahead of its other own sensors, and the unit stops
 * following the entry. Null when there is no such unit or template sensor on it. */
export async function detachSensor(
  vehicleId: string,
  sensorId: string,
): Promise<{ entryId: string; names: string[] } | Refusal | null> {
  const changes: SetChange[] = [];
  const result = await onUnit(vehicleId, async (tx, { unit, rows, fromTemplate }) => {
    if (!fromTemplate.some((s) => s.id === sensorId)) return null;
    const entryOf = (id: string) => id.slice(2, id.lastIndexOf('.'));
    const entryId = entryOf(sensorId);
    const detached = fromTemplate.filter((s) => entryOf(s.id) === entryId);
    const { copies, to } = copied(detached);
    const own = repointed([...copies, ...rows.map(defOf)], to);
    const kept = fromTemplate.filter((s) => !to.has(s.id));
    const refused = refusalOf([...kept, ...own]);
    if (refused) return refused;
    await rewrite(tx, vehicleId, own);
    await tx
      .update(vehicle)
      .set({ sensorDetached: [...unit.detached, entryId] })
      .where(eq(vehicle.id, vehicleId));
    changes.push({
      vehicleId,
      before: [...fromTemplate, ...rows.map(defOf)],
      after: [...kept, ...own],
    });
    return { entryId, names: copies.map((c) => c.name) };
  });
  await afterSensors(changes);
  return result;
}
