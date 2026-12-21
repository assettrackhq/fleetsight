// An organisation's sensor templates as a person keeps them. A write that changes what a unit reads
// is checked on every unit on the template before it lands, and refused whole for the first unit it
// would break, so no unit is ever left with a set that does not compile.

import { isDeepStrictEqual as same } from 'node:util';
import {
  type SensorTemplate,
  type SensorTemplateEntry,
  type SensorType,
  sensorOrder,
  sensorTemplateBody,
  sensorTemplatePatch,
} from '@fleetsight/contract';
import { and, asc, count, eq, inArray, ne, sql } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { db, type Tx, violatedUnique } from '../../db/client.js';
import { currentOrg } from '../../db/org.js';
import { sensor, sensorTemplate, sensorTemplateEntry, vehicle } from '../../db/schema.js';
import { newId } from '../../infra/id.js';
import { putInTrash } from '../trash/index.js';
import { afterSensors, type SetChange } from './channels.js';
import { readsOf } from './compile.js';
import { defOf, firstIssue, type Refusal } from './rows.js';
import {
  checkTemplate,
  entryDraft,
  entryRow,
  inTemplate,
  loadTemplate,
  oneEntry,
} from './templateCheck.js';
import { type TemplateOf, templateSensorsOf } from './templates.js';
import './trash.js';

const unitsOn = async (q: typeof db | Tx, ids: string[]) => {
  if (ids.length === 0) return new Map<string, number>();
  const rows = await q
    .select({ id: vehicle.sensorTemplateId, n: count() })
    .from(vehicle)
    .where(and(eq(vehicle.orgId, currentOrg()), inArray(vehicle.sensorTemplateId, ids)))
    .groupBy(vehicle.sensorTemplateId);
  return new Map(rows.map((r) => [r.id ?? '', r.n]));
};

/// Every organisation holds an `eh26`, so a template query names the organisation beside the id.
const mine = () => eq(sensorTemplate.orgId, currentOrg());
const oneTemplate = (id: string) => and(mine(), eq(sensorTemplate.id, id));

const answerOf = async (q: typeof db | Tx, t: TemplateOf): Promise<SensorTemplate> => ({
  ...t,
  units: (await unitsOn(q, [t.id])).get(t.id) ?? 0,
});

/** Every template of the caller's organisation by name, each with its entries in order. */
export async function listTemplates(): Promise<SensorTemplate[]> {
  const templates = await db
    .select({ id: sensorTemplate.id, name: sensorTemplate.name })
    .from(sensorTemplate)
    .where(mine())
    .orderBy(asc(sql`lower(${sensorTemplate.name})`));
  const ids = templates.map((t) => t.id);
  const rows =
    ids.length === 0
      ? []
      : await db
          .select()
          .from(sensorTemplateEntry)
          .where(
            and(
              eq(sensorTemplateEntry.orgId, currentOrg()),
              inArray(sensorTemplateEntry.templateId, ids),
            ),
          )
          .orderBy(asc(sensorTemplateEntry.position));
  const units = await unitsOn(db, ids);
  return templates.map((t) => ({
    ...t,
    entries: rows
      .filter((r) => r.templateId === t.id)
      .map(({ orgId: _, templateId: __, position: ___, createdAt: ____, ...e }) => e),
    units: units.get(t.id) ?? 0,
  }));
}

/// A template's name trimmed, or why it cannot be: names are unique ignoring case.
async function nameOf(tx: Tx, raw: string, self?: string): Promise<string | Refusal> {
  const name = raw.trim();
  if (name.length === 0 || name.length > limits.text.longestName)
    return { error: `a template's name is 1 to ${limits.text.longestName} characters` };
  const taken = await tx
    .select({ id: sensorTemplate.id })
    .from(sensorTemplate)
    .where(
      and(
        mine(),
        eq(sql`lower(${sensorTemplate.name})`, name.toLowerCase()),
        self === undefined ? undefined : ne(sensorTemplate.id, self),
      ),
    );
  return taken.length > 0 ? { error: `${name}: another template has this name` } : name;
}

/// A unit's own sensors, system ones aside, as entries of one formula each. A validator that reads
/// another of them now reads that one's template sensor. Refused when one reads a sensor of the
/// unit's template, which the new template would not hold.
async function entriesFrom(
  tx: Tx,
  vehicleId: string,
): Promise<SensorTemplateEntry[] | Refusal | null> {
  const unit = await tx.select({ id: vehicle.id }).from(vehicle).where(eq(vehicle.id, vehicleId));
  if (!unit[0]) return null;
  const rows = (
    await tx
      .select()
      .from(sensor)
      .where(eq(sensor.vehicleId, vehicleId))
      .orderBy(asc(sensor.position))
  ).map(defOf);
  const own = rows.filter((d) => d.type !== 'system');
  const fromTemplate = (await templateSensorsOf(tx, [vehicleId])).get(vehicleId) ?? [];
  const reading = readsOf([...fromTemplate, ...rows]);
  for (const d of own) {
    const read = fromTemplate.find((t) => reading.get(d.id)?.has(t.id));
    if (read)
      return { error: `${d.name} reads ${read.name}; detach it first or leave the template` };
  }
  const entryIds = new Map(own.map((d) => [d.id, newId()]));
  return own.map(({ id, formula, template: _, type, validator, ...fields }) => {
    const target = validator && entryIds.get(validator.sensorId);
    return {
      ...fields,
      id: entryIds.get(id) as string,
      type: type as SensorType,
      formulas: [formula],
      validator: validator && target ? { ...validator, sensorId: `t.${target}.1` } : validator,
    };
  });
}

/** What a unique index refused, as the pre-check would have: a write that raced another with the
 * same name. Null for any other error. */
export function takenRefusal(error: unknown, name: string): Refusal | null {
  const index = violatedUnique(error);
  if (index === 'sensor_template_name') return { error: `${name}: another template has this name` };
  if (index === 'sensor_template_entry_name')
    return { error: `${name}: another sensor has this name` };
  return null;
}

/// The write, with a unique violation on the name it sets answered as `takenRefusal` says.
async function named<T>(body: unknown, work: () => Promise<T>): Promise<T | Refusal> {
  try {
    return await work();
  } catch (error) {
    const name = (body as { name?: unknown } | null)?.name;
    const refused = takenRefusal(error, typeof name === 'string' ? name.trim() : '');
    if (refused) return refused;
    throw error;
  }
}

/** The template made, or the first refusal; null when `fromUnit` names no unit. */
export async function createTemplate(body: unknown): Promise<SensorTemplate | Refusal | null> {
  const parsed = sensorTemplateBody.safeParse(body);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  return await named(body, () =>
    db.transaction(async (tx) => {
      const name = await nameOf(tx, parsed.data.name);
      if (typeof name !== 'string') return name;
      const entries = parsed.data.fromUnit ? await entriesFrom(tx, parsed.data.fromUnit) : [];
      if (!entries) return null;
      if (!Array.isArray(entries)) return entries;
      const made: TemplateOf = { id: newId(), name, entries };
      const checked = await checkTemplate(tx, made);
      if (!Array.isArray(checked)) return checked;
      await tx.insert(sensorTemplate).values({ id: made.id, name });
      if (entries.length > 0)
        await tx.insert(sensorTemplateEntry).values(entries.map((e, i) => entryRow(made.id, e, i)));
      return { ...made, units: 0 };
    }),
  );
}

/// The template under a lock, the write, and the template as it answers afterwards; null when the
/// caller's organisation has no such template.
async function onTemplate<T>(
  id: string,
  work: (tx: Tx, t: TemplateOf) => Promise<T>,
): Promise<T | null> {
  return await db.transaction(async (tx) => {
    const t = await loadTemplate(tx, id, 'update');
    return t ? await work(tx, t) : null;
  });
}

/** The template before and after the rename; its sensors keep their names. */
export async function renameTemplate(
  id: string,
  body: unknown,
): Promise<{ before: string; after: SensorTemplate } | Refusal | null> {
  return await named(body, () =>
    onTemplate(id, async (tx, t) => {
      const parsed = sensorTemplatePatch.safeParse(body);
      if (!parsed.success) return { error: firstIssue(parsed.error) };
      const name = await nameOf(tx, parsed.data.name, id);
      if (typeof name !== 'string') return name;
      await tx.update(sensorTemplate).set({ name }).where(oneTemplate(id));
      return { before: t.name, after: await answerOf(tx, { ...t, name }) };
    }),
  );
}

/** The template and its entries go to the trash for `FS_TRASH_DAYS` days; refused while a unit
 * follows it. */
export async function deleteTemplate(
  id: string,
  by: { id: string | null; name: string } = { id: null, name: '' },
): Promise<TemplateOf | Refusal | null> {
  return await onTemplate(id, async (tx, t) => {
    const n = (await unitsOn(tx, [id])).get(id) ?? 0;
    if (n > 0) return { error: `${t.name}: units follow this template` };
    await putInTrash('sensor_template', id, by);
    return t;
  });
}

export async function createEntry(
  id: string,
  body: unknown,
): Promise<SensorTemplateEntry | Refusal | null> {
  const changes: SetChange[] = [];
  const made = await named(body, () =>
    onTemplate(id, async (tx, t) => {
      const draft = entryDraft(body);
      if ('error' in draft) return draft;
      const checked = await checkTemplate(tx, { ...t, entries: [...t.entries, draft] }, t);
      if (!Array.isArray(checked)) return checked;
      const position = await tx
        .select({ last: sql<number | null>`max(${sensorTemplateEntry.position})` })
        .from(sensorTemplateEntry)
        .where(inTemplate(id));
      await tx
        .insert(sensorTemplateEntry)
        .values(entryRow(id, draft, (position[0]?.last ?? -1) + 1));
      changes.push(...checked);
      return draft;
    }),
  );
  await afterSensors(changes);
  return made;
}

/** The entry before and after; `after` is `before` itself when the body changes nothing. */
export async function changeEntry(
  id: string,
  entryId: string,
  body: unknown,
): Promise<{ before: SensorTemplateEntry; after: SensorTemplateEntry } | Refusal | null> {
  const changes: SetChange[] = [];
  const changed = await named(body, () =>
    onTemplate(id, async (tx, t) => {
      const before = t.entries.find((e) => e.id === entryId);
      if (!before) return null;
      const after = entryDraft(body, before);
      if ('error' in after) return after;
      if (same(after, before)) return { before, after: before };
      const entries = t.entries.map((e) => (e.id === entryId ? after : e));
      const checked = await checkTemplate(tx, { ...t, entries }, t);
      if (!Array.isArray(checked)) return checked;
      const { id: _, ...fields } = after;
      await tx.update(sensorTemplateEntry).set(fields).where(oneEntry(id, entryId));
      changes.push(...checked);
      return { before, after };
    }),
  );
  await afterSensors(changes);
  return changed;
}

/** The entry that went to the trash for `FS_TRASH_DAYS` days, or why it cannot: a unit's own
 * sensor may read it. */
export async function deleteEntry(
  id: string,
  entryId: string,
  by: { id: string | null; name: string } = { id: null, name: '' },
): Promise<SensorTemplateEntry | Refusal | null> {
  const changes: SetChange[] = [];
  const result = await onTemplate(id, async (tx, t) => {
    const gone = t.entries.find((e) => e.id === entryId);
    if (!gone) return null;
    const entries = t.entries.filter((e) => e !== gone);
    const checked = await checkTemplate(tx, { ...t, entries }, t);
    if (!Array.isArray(checked)) return checked;
    await putInTrash('sensor_template_entry', entryId, by);
    changes.push(...checked);
    return gone;
  });
  await afterSensors(changes);
  return result;
}

/** The template with its entries in the order asked, which names every one once. Order changes
 * no set a unit compiles, so nothing is checked beyond the list. */
export async function reorderEntries(
  id: string,
  body: unknown,
): Promise<SensorTemplate | Refusal | null> {
  return await onTemplate(id, async (tx, t) => {
    const parsed = sensorOrder.safeParse(body);
    if (!parsed.success) return { error: firstIssue(parsed.error) };
    const ids = parsed.data.ids;
    const byId = new Map(t.entries.map((e) => [e.id, e]));
    if (
      ids.length !== t.entries.length ||
      new Set(ids).size !== ids.length ||
      !ids.every((e) => byId.has(e))
    )
      return { error: 'the order must name every entry of the template once' };
    for (const [position, e] of ids.entries())
      await tx.update(sensorTemplateEntry).set({ position }).where(oneEntry(id, e));
    return await answerOf(tx, {
      ...t,
      entries: ids.map((e) => byId.get(e) as SensorTemplateEntry),
    });
  });
}
