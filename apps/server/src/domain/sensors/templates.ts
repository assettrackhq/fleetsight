// What a unit reads from the template it follows: the template's entries as sensors, ahead of the
// unit's own, minus the entries the unit detached.

import {
  type SensorDef,
  type SensorTemplateEntry,
  templateSensors,
} from '@fleetsight-core/contract';
import { and, asc, eq, inArray } from 'drizzle-orm';
import type { Db, Tx } from '../../db/client.js';
import { sensorTemplate, sensorTemplateEntry, vehicle } from '../../db/schema.js';

export interface TemplateOf {
  id: string;
  name: string;
  entries: SensorTemplateEntry[];
}

export { templateSensors } from '@fleetsight-core/contract';

/** Each of these units' template sensors; a unit on no template, or on an empty one, is absent. */
export async function templateSensorsOf(
  q: Db | Tx,
  vehicleIds: string[],
): Promise<Map<string, SensorDef[]>> {
  const found = new Map<string, SensorDef[]>();
  if (vehicleIds.length === 0) return found;
  // Joined on org_id as well as the id: a template's id is its organisation's own, and a read
  // across organisations would otherwise find every organisation's `eh26`.
  const rows = await q
    .select({
      unit: vehicle.id,
      detached: vehicle.sensorDetached,
      name: sensorTemplate.name,
      entry: sensorTemplateEntry,
    })
    .from(vehicle)
    .innerJoin(
      sensorTemplate,
      and(eq(sensorTemplate.orgId, vehicle.orgId), eq(sensorTemplate.id, vehicle.sensorTemplateId)),
    )
    .innerJoin(
      sensorTemplateEntry,
      and(
        eq(sensorTemplateEntry.orgId, sensorTemplate.orgId),
        eq(sensorTemplateEntry.templateId, sensorTemplate.id),
      ),
    )
    .where(inArray(vehicle.id, vehicleIds))
    .orderBy(asc(sensorTemplateEntry.position));
  const byUnit = new Map<string, { template: TemplateOf; detached: string[] }>();
  for (const { unit, detached, name, entry } of rows) {
    const { orgId: _, templateId, position: __, createdAt: ___, ...e } = entry;
    const one = byUnit.get(unit) ?? { template: { id: templateId, name, entries: [] }, detached };
    one.template.entries.push(e);
    byUnit.set(unit, one);
  }
  for (const [unit, { template, detached }] of byUnit) {
    const sensors = templateSensors(template, { detached });
    if (sensors.length > 0) found.set(unit, sensors);
  }
  return found;
}
