// What a template write needs before it lands: the template under a lock, an entry body as the entry
// it would save, and the check that the template still compiles on its own and on every unit on it.
// The module's own; its index does not re-export it.

import {
  type SensorDef,
  type SensorTemplateEntry,
  type SensorType,
  sensorTemplateEntryBody,
  sensorTemplateEntryPatch,
} from '@fleetsight-core/contract';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { rowsOf, type Tx } from '../../db/client.js';
import { currentOrg } from '../../db/org.js';
import { sensor, sensorTemplate, sensorTemplateEntry, vehicle } from '../../db/schema.js';
import type { SetChange } from './channels.js';
import { draftOf } from './config.js';
import { withDefaults } from './defaults.js';
import { defOf, firstIssue, type Refusal, refusalOf } from './rows.js';
import { type TemplateOf, templateSensors } from './templates.js';

/// The template and its entries in order, locked so template writes and applies to it go one after
/// another; null when the caller's organisation has none by that id. Every organisation holds an
/// `eh26`, so each query names the organisation as well as the id: RLS alone holds only while the view
/// is one organisation's.
export async function loadTemplate(
  tx: Tx,
  id: string,
  strength: 'update' | 'share',
): Promise<TemplateOf | null> {
  const found = await tx
    .select({ id: sensorTemplate.id, name: sensorTemplate.name })
    .from(sensorTemplate)
    .where(and(eq(sensorTemplate.orgId, currentOrg()), eq(sensorTemplate.id, id)))
    .for(strength);
  if (!found[0]) return null;
  const rows = await tx
    .select()
    .from(sensorTemplateEntry)
    .where(inTemplate(id))
    .orderBy(asc(sensorTemplateEntry.position));
  const entries = rows.map(
    ({ orgId: _, templateId: __, position: ___, createdAt: ____, ...e }) => e,
  );
  return { ...found[0], entries };
}

/// An entry as the sensor its first formula gives a unit, for `draftOf` to judge.
const asSensor = ({ formulas, ...fields }: SensorTemplateEntry): SensorDef => ({
  ...fields,
  formula: formulas[0] ?? '',
  channel: fields.type === 'lensCovered' ? (fields.channel ?? 1) : fields.channel,
  template: null,
});

/**
 * A body as the entry it would save, or the first refusal: a new entry without `base`, a change of
 * it with one. The fields are judged as a sensor's are; the formulas each by the compile that
 * follows.
 */
export function entryDraft(
  body: unknown,
  base?: SensorTemplateEntry,
): SensorTemplateEntry | Refusal {
  const parsed = (base ? sensorTemplateEntryPatch : sensorTemplateEntryBody).safeParse(body);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const { formulas, channel: asked, ...rest } = parsed.data;
  const all = formulas ?? base?.formulas ?? [];
  if (all.length > limits.sensors.templateFormulas)
    return { error: `an entry holds at most ${limits.sensors.templateFormulas} formulas` };
  const type = rest.type ?? base?.type;
  const channel = asked === undefined ? (base?.channel ?? null) : asked;
  const draft = draftOf(
    {
      ...rest,
      ...(formulas ? { formula: formulas[0] } : {}),
      channel: type === 'lensCovered' ? (channel ?? 1) : channel,
    },
    base && asSensor(base),
  );
  if ('error' in draft) return draft;
  if (channel !== null && all.length > 1)
    return {
      error: `${draft.name}: an entry of several formulas watches channels 1 to ${all.length}`,
    };
  const { formula: _, channel: __, template: ___, ...fields } = draft;
  return { ...fields, type: draft.type as SensorType, formulas: all, channel };
}

/// The system sensors every unit is seeded with, from the function the seed reads them from.
async function systemSensors(): Promise<SensorDef[]> {
  const rows = await rowsOf<
    Pick<SensorDef, 'id' | 'name' | 'formula' | 'unit' | 'icon' | 'digital'>
  >(
    sql`SELECT id, name, formula, unit, icon, digital FROM app.default_sensors() WHERE type = 'system' ORDER BY position`,
  );
  return rows.map((r) => withDefaults({ ...r, type: 'system' }));
}

const tooMany = { error: `a unit holds at most ${limits.sensors.perUnit} sensors` };

/**
 * Each unit on the template with its set under `before` and under the template, when the template
 * would compile beside the system sensors and on every unit on it, else the first refusal, naming
 * the unit. The units are locked, so a write to one of their own sensors waits for this one and
 * compiles with the template it leaves.
 */
export async function checkTemplate(
  tx: Tx,
  template: TemplateOf,
  before: TemplateOf = template,
): Promise<Refusal | SetChange[]> {
  // On its own, but beside the system sensors every unit has, so an entry may read $[Speed].
  const all = [...templateSensors(template, { detached: [] }), ...(await systemSensors())];
  if (all.length > limits.sensors.perUnit) return tooMany;
  const alone = refusalOf(all);
  if (alone) return alone;
  const units = await tx
    .select({ id: vehicle.id, name: vehicle.name, detached: vehicle.sensorDetached })
    .from(vehicle)
    .where(and(eq(vehicle.orgId, currentOrg()), eq(vehicle.sensorTemplateId, template.id)))
    .orderBy(asc(vehicle.name), asc(vehicle.id))
    .for('update');
  if (units.length === 0) return [];
  const rows = await tx
    .select()
    .from(sensor)
    .where(
      inArray(
        sensor.vehicleId,
        units.map((u) => u.id),
      ),
    )
    .orderBy(asc(sensor.position));
  const changes: SetChange[] = [];
  for (const unit of units) {
    const own = rows.filter((r) => r.vehicleId === unit.id).map(defOf);
    const set = [...templateSensors(template, unit), ...own];
    const refused = set.length > limits.sensors.perUnit ? tooMany : refusalOf(set);
    if (refused) return { error: `${unit.name}: ${refused.error}` };
    changes.push({
      vehicleId: unit.id,
      before: [...templateSensors(before, unit), ...own],
      after: set,
    });
  }
  return changes;
}

/// An entry's row from the entry and its place.
export const entryRow = (templateId: string, e: SensorTemplateEntry, position: number) => ({
  ...e,
  templateId,
  position,
});

/// The entries of the caller's organisation's template by that id.
export const inTemplate = (templateId: string) =>
  and(eq(sensorTemplateEntry.orgId, currentOrg()), eq(sensorTemplateEntry.templateId, templateId));

export const oneEntry = (templateId: string, id: string) =>
  and(inTemplate(templateId), eq(sensorTemplateEntry.id, id));
