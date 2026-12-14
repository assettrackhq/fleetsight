// What a unit reads from the template it follows: the template's entries as sensors, ahead of the
// unit's own, minus the entries the unit detached.

import type { SensorDef, SensorTemplateEntry } from '@fleetsight-core/contract';
import { and, asc, eq, inArray } from 'drizzle-orm';
import type { Db, Tx } from '../../db/client.js';
import { sensorTemplate, sensorTemplateEntry, vehicle } from '../../db/schema.js';

export interface TemplateOf {
  id: string;
  name: string;
  entries: SensorTemplateEntry[];
}

/**
 * The sensors a unit on this template reads, in template order. An entry with one formula is one
 * sensor named as the entry, with n formulas n sensors named `<name> 1..n`; the i-th is
 * `t.<entry>.<i>`, so a chart or a chip keeps pointing at it across edits. A lens covered entry of
 * one formula watches the channel it names, 1 when none; of several, the i-th watches channel i.
 */
export function templateSensors(
  template: TemplateOf,
  unit: { detached: readonly string[] },
): SensorDef[] {
  const ref = { id: template.id, name: template.name };
  return template.entries
    .filter((e) => !unit.detached.includes(e.id))
    .flatMap(({ id, formulas, ...fields }) =>
      formulas.map((formula, i) => ({
        ...fields,
        id: `t.${id}.${i + 1}`,
        name: formulas.length === 1 ? fields.name : `${fields.name} ${i + 1}`,
        formula,
        channel:
          fields.type !== 'lensCovered'
            ? null
            : formulas.length === 1
              ? (fields.channel ?? 1)
              : i + 1,
        template: ref,
      })),
    );
}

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
