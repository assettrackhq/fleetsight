// A unit following a template: put on one, taken off, and one entry detached. None of these lets a
// reading vanish: a sensor the unit stops following becomes its own, with the same name and fields.

import {
  entriesLeftOut,
  type SensorDef,
  type SensorType,
  SINGLE_TYPES,
  sensorTemplateGroupBody,
  unitTemplateBody,
} from '@routly/contract';
import { and, asc, eq, inArray, ne } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { db, type Tx } from '../../db/client.js';
import { sensor, vehicle } from '../../db/schema.js';
import { newId } from '../../infra/id.js';
import { getUnitGroup } from '../fleet/index.js';
import { afterSensors, type SetChange } from './channels.js';
import { defOf, firstIssue, lockUnit, onUnit, type Refusal, refusalOf, rewrite } from './rows.js';
import { loadTemplate } from './templateCheck.js';
import { type TemplateOf, templateSensors } from './templates.js';

export const NO_TEMPLATE: Refusal = { error: 'no such template' };
export const NO_GROUP: Refusal = { error: 'no such group' };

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

/// The incoming sensor that takes the place of a unit's own: by name, or by a single type.
const partnerIn = (incoming: SensorDef[]) => (o: SensorDef) =>
  o.type === 'system'
    ? undefined
    : incoming.find((t) => folded(t) === folded(o) || (single(o) && t.type === o.type));

export interface Followed {
  /// The template the unit followed before, if any.
  left: string | null;
  /// The template it follows now, if any.
  to: string | null;
  /// The names of the own sensors the template's took the place of.
  removed: string[];
}
export type FollowedUnit = Followed & { unitId: string };
type NamedRefusal = Refusal & { unitName?: string };

async function followOne(
  tx: Tx,
  vehicleId: string,
  target: TemplateOf | null,
  changes: SetChange[],
): Promise<Followed | NamedRefusal | null> {
  const locked = await lockUnit(tx, vehicleId);
  if (!locked) return null;
  const left = locked.unit.template?.id ?? null;
  if (!target && left === null) return { left, to: null, removed: [] };

  const { copies, to } = copied(locked.fromTemplate);
  let own = repointed([...copies, ...locked.rows.map(defOf)], to);
  const detached = target ? entriesLeftOut(target, locked.rows.map(defOf)) : [];
  const incoming = target ? templateSensors(target, { detached }) : [];
  const partner = partnerIn(incoming);
  const removed = own.filter((o) => partner(o));
  const instead = new Map(removed.map((o) => [o.id, partner(o)?.id as string]));
  own = repointed(
    own.filter((o) => !instead.has(o.id)),
    instead,
  );

  const set = [...incoming, ...own];
  if (set.length > limits.sensors.perUnit)
    return {
      error: `a unit holds at most ${limits.sensors.perUnit} sensors`,
      unitName: locked.unit.name,
    };
  const refused = refusalOf(set);
  if (refused) return { ...refused, unitName: locked.unit.name };
  await rewrite(tx, vehicleId, own);
  await tx
    .update(vehicle)
    .set({ sensorTemplateId: target?.id ?? null, sensorDetached: detached })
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
}

class FollowStopped extends Error {
  constructor(readonly result: NamedRefusal | null) {
    super();
  }
}

/** The same per-unit write over a list, committed only when every unit's complete set compiles. */
async function followUnits(
  vehicleIds: string[],
  templateId: string | null,
): Promise<FollowedUnit[] | NamedRefusal | null> {
  const changes: SetChange[] = [];
  try {
    const followed = await db.transaction(async (tx) => {
      // The template before every unit, the order a template write takes them in.
      const target = templateId === null ? null : await loadTemplate(tx, templateId, 'share');
      if (templateId !== null && !target) throw new FollowStopped(NO_TEMPLATE);
      const result: FollowedUnit[] = [];
      for (const unitId of vehicleIds) {
        const one = await followOne(tx, unitId, target, changes);
        if (!one || 'error' in one) throw new FollowStopped(one);
        result.push({ ...one, unitId });
      }
      return result;
    });
    await afterSensors(changes);
    return followed;
  } catch (error) {
    // A refusal unwinds the transaction before its queued recomputes are followed by any audit.
    if (error instanceof FollowStopped) return error.result;
    throw error;
  }
}

/**
 * Puts the unit on the template, or with null takes it off. Leaving makes every template sensor the
 * unit's own first; applying then removes the own sensors, system ones aside, that clash with the
 * template's by name or by a single type, save the one `entriesLeftOut` keeps, and a validator that
 * read one of them reads the template sensor that took its place. Null when there is no such unit;
 * `NO_TEMPLATE` when there is no such template.
 */
export async function followTemplate(
  vehicleId: string,
  body: unknown,
): Promise<Followed | Refusal | null> {
  const parsed = unitTemplateBody.safeParse(body);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const followed = await followUnits([vehicleId], parsed.data.templateId);
  if (followed === null || 'error' in followed) return followed;
  return followed[0] ?? null;
}

/**
 * The own sensors `followTemplateGroup` would remove now, by name with the number of units that lose
 * one. A sensor detached from the template is the unit's own, so it counts.
 */
export async function templateGroupLoss(
  templateId: string,
  groupId: string,
): Promise<{ removed: { name: string; units: number }[] } | Refusal> {
  const group = await getUnitGroup(groupId);
  if (!group) return NO_GROUP;
  const target = await db.transaction((tx) => loadTemplate(tx, templateId, 'share'));
  if (!target) return NO_TEMPLATE;
  const own = await db
    .select()
    .from(sensor)
    .where(and(inArray(sensor.vehicleId, group.unitIds), ne(sensor.type, 'system')))
    .orderBy(asc(sensor.position), asc(sensor.name));
  const defs = new Map<string, SensorDef[]>();
  for (const row of own) defs.set(row.vehicleId, [...(defs.get(row.vehicleId) ?? []), defOf(row)]);
  const partners = new Map(
    [...defs].map(([id, unit]) => [
      id,
      partnerIn(templateSensors(target, { detached: entriesLeftOut(target, unit) })),
    ]),
  );
  const units = new Map<string, Set<string>>();
  for (const row of own) {
    if (!partners.get(row.vehicleId)?.(defOf(row))) continue;
    units.set(row.name, (units.get(row.name) ?? new Set()).add(row.vehicleId));
  }
  return { removed: [...units].map(([name, on]) => ({ name, units: on.size })) };
}

/** Every current member of a group follows the template, or none does when one member refuses. */
export async function followTemplateGroup(
  templateId: string,
  body: unknown,
): Promise<FollowedUnit[] | Refusal | null> {
  const parsed = sensorTemplateGroupBody.safeParse(body);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const group = await getUnitGroup(parsed.data.groupId);
  if (!group) return NO_GROUP;
  const followed = await followUnits(group.unitIds, templateId);
  if (followed && 'error' in followed && followed !== NO_TEMPLATE && followed.unitName)
    return { error: `${followed.unitName}: ${followed.error}` };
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
