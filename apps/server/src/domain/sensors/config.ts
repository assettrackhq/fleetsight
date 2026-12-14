// A unit's sensors as a person sets them up. Every write is checked by compiling the whole set it
// leaves behind, so no write can strand a formula, close a loop or add a second of a single type.

import { isDeepStrictEqual as same } from 'node:util';
import {
  type SensorDef,
  type SensorTemplateRef,
  sensorBody,
  sensorOrder,
  sensorPatch,
} from '@fleetsight-core/contract';
import { and, asc, eq, inArray } from 'drizzle-orm';
import type { z } from 'zod';
import { limits } from '../../config/limits.js';
import { db, type Tx } from '../../db/client.js';
import { sensor, sensorTemplate, vehicle } from '../../db/schema.js';
import { newId } from '../../infra/id.js';
import { compileSet } from './compile.js';
import { withDefaults } from './defaults.js';
import { templateSensorsOf } from './templates.js';

type Refusal = { error: string };
type Row = typeof sensor.$inferSelect;

const defOf = ({
  orgId: _,
  vehicleId: __,
  position: ___,
  createdAt: ____,
  ...d
}: Row): SensorDef => ({ ...d, template: null });

/// A definition as its row stores it: a unit's own sensor follows no template.
const rowOf = ({ template: _, ...d }: SensorDef) => d;

/**
 * Every sensor of each of these units: its template's first, in template order, then its own in
 * position order. A unit with none is absent.
 */
export async function sensorsOf(vehicleIds: string[]): Promise<Map<string, SensorDef[]>> {
  const found = await templateSensorsOf(db, vehicleIds);
  if (vehicleIds.length === 0) return found;
  const rows = await db
    .select()
    .from(sensor)
    .where(inArray(sensor.vehicleId, vehicleIds))
    .orderBy(asc(sensor.position));
  for (const row of rows)
    found.set(row.vehicleId, [...(found.get(row.vehicleId) ?? []), defOf(row)]);
  return found;
}

/** The unit's sensors as `sensorsOf` lists them and the template it follows, or null when there
 * is no such unit. */
export async function listSensors(
  vehicleId: string,
): Promise<{ sensors: SensorDef[]; template: SensorTemplateRef | null } | null> {
  const unit = await db
    .select({ id: sensorTemplate.id, name: sensorTemplate.name })
    .from(vehicle)
    .leftJoin(
      sensorTemplate,
      and(eq(sensorTemplate.orgId, vehicle.orgId), eq(sensorTemplate.id, vehicle.sensorTemplateId)),
    )
    .where(eq(vehicle.id, vehicleId));
  if (!unit[0]) return null;
  const { id, name } = unit[0];
  return {
    sensors: (await sensorsOf([vehicleId])).get(vehicleId) ?? [],
    template: id !== null && name !== null ? { id, name } : null,
  };
}

/// The first thing wrong with a body: a path and a sentence, not a zod tree.
const firstIssue = (error: z.ZodError): string => {
  const issue = error.issues[0];
  if (!issue) return 'not a sensor';
  const path = issue.path.join('.');
  return path === '' ? issue.message : `${path}: ${issue.message}`;
};

/**
 * A body as the definition it would save, or the first refusal. Without `base` it is a new sensor
 * and every field left out takes its default; with one it is a change and the base fills the rest.
 * What it cannot see, the rest of the unit, is `compileSet`'s to judge.
 */
export function draftOf(body: unknown, base?: SensorDef): SensorDef | Refusal {
  const parsed = base ? sensorPatch.safeParse(body) : sensorBody.safeParse(body);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const name = (parsed.data.name ?? base?.name ?? '').trim();
  if (name.length === 0 || name.length > limits.text.longestName)
    return { error: `a sensor's name is 1 to ${limits.text.longestName} characters` };
  const draft = base
    ? { ...retyped(base, parsed.data.type), ...parsed.data, name }
    : withDefaults({ ...(parsed.data as z.infer<typeof sensorBody>), id: newId(), name });

  if (draft.type === 'lensCovered' && draft.channel === null)
    return { error: `${name}: a lens covered sensor names its channel` };
  if (draft.type !== 'lensCovered' && draft.channel !== null)
    return { error: `${name}: only a lens covered sensor names a channel` };
  if (draft.calibration.length > limits.sensors.tablePoints)
    return { error: `a calibration table holds at most ${limits.sensors.tablePoints} points` };
  if (draft.intervals.length > limits.sensors.intervals)
    return { error: `a sensor reads at most ${limits.sensors.intervals} intervals` };
  if (draft.intervals.some((i) => i.from !== null && i.to !== null && i.from >= i.to))
    return { error: `${name}: an interval runs from a smaller value to a larger one` };
  if (draft.min !== null && draft.max !== null && draft.min > draft.max)
    return { error: `${name}: its lowest valid value is not above its highest` };
  return draft;
}

/// The base as the new type would start it: a field still holding the old type's default (the icon
/// of its type) takes the new type's, and anything a person set stays theirs.
function retyped(base: SensorDef, type: SensorDef['type'] | undefined): SensorDef {
  if (type === undefined || type === base.type) return base;
  const before = withDefaults({ ...pick(base), type: base.type });
  const after = withDefaults({ ...pick(base), type });
  const out: Record<string, unknown> = { ...base, type };
  for (const key of Object.keys(after) as (keyof SensorDef)[])
    if (same(base[key], before[key])) out[key] = after[key];
  return out as SensorDef;
}

/// Only what withDefaults requires, so every other field comes back as its default.
const pick = ({ id, name, formula }: SensorDef) => ({ id, name, formula });

/// The unit's own rows under a lock on the unit, so two writes to one unit are checked one after the
/// other and the set each compiles is the set it leaves. Only own rows are written here; the
/// template's sensors come along because every set a write leaves is compiled with them. Null when
/// there is no such unit.
async function onUnit<T>(
  vehicleId: string,
  work: (tx: Tx, rows: Row[], fromTemplate: SensorDef[]) => Promise<T>,
): Promise<T | null> {
  return await db.transaction(async (tx) => {
    const unit = await tx
      .select({ id: vehicle.id })
      .from(vehicle)
      .where(eq(vehicle.id, vehicleId))
      .for('update');
    if (!unit[0]) return null;
    const rows = await tx
      .select()
      .from(sensor)
      .where(eq(sensor.vehicleId, vehicleId))
      .orderBy(asc(sensor.position));
    const fromTemplate = (await templateSensorsOf(tx, [vehicleId])).get(vehicleId) ?? [];
    return await work(tx, rows, fromTemplate);
  });
}

const refusalOf = (defs: SensorDef[]): Refusal | null => {
  const set = compileSet(defs);
  return 'error' in set ? set : null;
};

const one = (vehicleId: string, id: string) =>
  and(eq(sensor.vehicleId, vehicleId), eq(sensor.id, id));

const FIXED = { error: 'system sensors are fixed' };

export async function createSensor(
  vehicleId: string,
  body: unknown,
): Promise<SensorDef | Refusal | null> {
  return await onUnit(vehicleId, async (tx, rows, fromTemplate) => {
    if (rows.length + fromTemplate.length >= limits.sensors.perUnit)
      return { error: `a unit holds at most ${limits.sensors.perUnit} sensors` };
    const draft = draftOf(body);
    if ('error' in draft) return draft;
    const refused = refusalOf([...fromTemplate, ...rows.map(defOf), draft]);
    if (refused) return refused;
    const position = Math.max(-1, ...rows.map((r) => r.position)) + 1;
    await tx.insert(sensor).values({ ...rowOf(draft), vehicleId, position });
    return draft;
  });
}

/** The sensor before and after; `after` is `before` itself when the body changes nothing, and
 * nothing is written. Null when there is no such unit or sensor. */
export async function changeSensor(
  vehicleId: string,
  sensorId: string,
  body: unknown,
): Promise<{ before: SensorDef; after: SensorDef } | Refusal | null> {
  return await onUnit(vehicleId, async (tx, rows, fromTemplate) => {
    const row = rows.find((r) => r.id === sensorId);
    if (!row) return null;
    if (row.type === 'system') return FIXED;
    const before = defOf(row);
    const after = draftOf(body, before);
    if ('error' in after) return after;
    if (same(after, before)) return { before, after: before };
    const refused = refusalOf([
      ...fromTemplate,
      ...rows.map((r) => (r.id === sensorId ? after : defOf(r))),
    ]);
    if (refused) return refused;
    const { id: _, ...fields } = rowOf(after);
    await tx.update(sensor).set(fields).where(one(vehicleId, sensorId));
    return { before, after };
  });
}

/** The sensor that went; null when there is no such unit or sensor. */
export async function deleteSensor(
  vehicleId: string,
  sensorId: string,
): Promise<SensorDef | Refusal | null> {
  return await onUnit(vehicleId, async (tx, rows, fromTemplate) => {
    const row = rows.find((r) => r.id === sensorId);
    if (!row) return null;
    if (row.type === 'system') return FIXED;
    const refused = refusalOf([
      ...fromTemplate,
      ...rows.filter((r) => r.id !== sensorId).map(defOf),
    ]);
    if (refused) return refused;
    await tx.delete(sensor).where(one(vehicleId, sensorId));
    return defOf(row);
  });
}

/** The unit's own sensors in the order asked, which names every one of them once; a template's
 * sensors keep the template's order, ahead of them. */
export async function reorderSensors(
  vehicleId: string,
  body: unknown,
): Promise<SensorDef[] | Refusal | null> {
  return await onUnit(vehicleId, async (tx, rows, fromTemplate) => {
    const parsed = sensorOrder.safeParse(body);
    if (!parsed.success) return { error: firstIssue(parsed.error) };
    const ids = parsed.data.ids;
    const byId = new Map(rows.map((r) => [r.id, r]));
    if (
      ids.length !== rows.length ||
      new Set(ids).size !== ids.length ||
      !ids.every((id) => byId.has(id))
    )
      return { error: 'the order must name every sensor of the unit once' };
    const ordered = ids.map((id) => defOf(byId.get(id) as Row));
    const refused = refusalOf([...fromTemplate, ...ordered]);
    if (refused) return refused;
    for (const [position, id] of ids.entries())
      await tx.update(sensor).set({ position }).where(one(vehicleId, id));
    return [...fromTemplate, ...ordered];
  });
}
