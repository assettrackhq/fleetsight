// What every write to a unit's sensors shares: its rows as definitions and back, the lock that puts
// two writes to one unit one after the other, and the compile every set a write leaves goes through.
// The module's own; its index does not re-export it.

import type { SensorDef, SensorTemplateRef } from '@fleetsight-core/contract';
import { and, asc, eq } from 'drizzle-orm';
import type { z } from 'zod';
import { db, type Tx } from '../../db/client.js';
import { sensor, sensorTemplate, vehicle } from '../../db/schema.js';
import { compileSet } from './compile.js';
import { templateSensorsOf } from './templates.js';

export type Refusal = { error: string };
export type Row = typeof sensor.$inferSelect;

export const defOf = ({
  orgId: _,
  vehicleId: __,
  position: ___,
  createdAt: ____,
  ...d
}: Row): SensorDef => ({ ...d, template: null });

/// A definition as its row stores it: a unit's own sensor follows no template.
export const rowOf = ({ template: _, ...d }: SensorDef) => d;

/// The first thing wrong with a body: a path and a sentence, not a zod tree.
export const firstIssue = (error: z.ZodError): string => {
  const issue = error.issues[0];
  if (!issue) return 'not a sensor';
  const path = issue.path.join('.');
  return path === '' ? issue.message : `${path}: ${issue.message}`;
};

export const refusalOf = (defs: SensorDef[]): Refusal | null => {
  const set = compileSet(defs);
  return 'error' in set ? set : null;
};

export interface Locked {
  unit: { id: string; name: string; detached: string[]; template: SensorTemplateRef | null };
  /// The unit's own rows in position order.
  rows: Row[];
  fromTemplate: SensorDef[];
}

/// The unit under a lock, its own rows and its template's sensors read after the lock, so the set a
/// write compiles is the set it leaves. Null when there is no such unit.
export async function lockUnit(tx: Tx, vehicleId: string): Promise<Locked | null> {
  const found = await tx
    .select({
      id: vehicle.id,
      name: vehicle.name,
      detached: vehicle.sensorDetached,
      templateId: sensorTemplate.id,
      templateName: sensorTemplate.name,
    })
    .from(vehicle)
    .leftJoin(
      sensorTemplate,
      and(eq(sensorTemplate.orgId, vehicle.orgId), eq(sensorTemplate.id, vehicle.sensorTemplateId)),
    )
    .where(eq(vehicle.id, vehicleId))
    .for('update', { of: vehicle });
  const one = found[0];
  if (!one) return null;
  const { templateId, templateName, ...unit } = one;
  const template =
    templateId !== null && templateName !== null ? { id: templateId, name: templateName } : null;
  const rows = await tx
    .select()
    .from(sensor)
    .where(eq(sensor.vehicleId, vehicleId))
    .orderBy(asc(sensor.position));
  const fromTemplate = (await templateSensorsOf(tx, [vehicleId])).get(vehicleId) ?? [];
  return { unit: { ...unit, template }, rows, fromTemplate };
}

/// `lockUnit` in a transaction of its own. Only own rows are written under it; the template's
/// sensors come along because every set a write leaves is compiled with them.
export async function onUnit<T>(
  vehicleId: string,
  work: (tx: Tx, locked: Locked) => Promise<T>,
): Promise<T | null> {
  return await db.transaction(async (tx) => {
    const locked = await lockUnit(tx, vehicleId);
    return locked ? await work(tx, locked) : null;
  });
}

/// The unit's own sensors replaced by these, in this order.
export async function rewrite(tx: Tx, vehicleId: string, defs: SensorDef[]): Promise<void> {
  await tx.delete(sensor).where(eq(sensor.vehicleId, vehicleId));
  if (defs.length > 0)
    await tx
      .insert(sensor)
      .values(defs.map((d, position) => ({ ...rowOf(d), vehicleId, position })));
}
