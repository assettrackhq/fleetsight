// What an alert keeps when something it names is removed: a person, a unit or group, a zone.

import type { AlertCondition, AlertFilter } from '@routly/contract';
import { eq, sql } from 'drizzle-orm';
import { ALL, serially } from '../../adapters/engine/index.js';
import { columns, db } from '../../db/client.js';
import { alert } from '../../db/schema.js';
import { cancelOwed } from './act.js';
import { dropEngine, firingIdsOf } from './engine.js';

/**
 * Takes a removed person off every action that names them: a task assigns nobody, and the people
 * an email, push or pop-up reaches no longer include them, so no later firing names nobody.
 * Answers the alerts changed. What the alert does otherwise is unchanged, so nothing open under it
 * is dropped.
 */
export async function forgetPerson(userId: string): Promise<string[]> {
  const rows = await db
    .update(alert)
    .set({
      actions: sql`(select jsonb_agg(case
        when a->>'kind' = 'task' and a->>'assignee' = ${userId}
          then jsonb_set(a, '{assignee}', 'null')
        when (a->'to'->'userIds') ? ${userId}
          then jsonb_set(a, '{to,userIds}', (a->'to'->'userIds') - ${userId}::text)
        else a end order by n)
        from jsonb_array_elements(${alert.actions}) with ordinality as t(a, n))`,
      updatedAt: new Date(),
    })
    .where(
      sql`exists (select 1 from jsonb_array_elements(${alert.actions}) as a
        where a->>'assignee' = ${userId} or (a->'to'->'userIds') ? ${userId})`,
    )
    .returning({ id: alert.id });
  return rows.map((row) => row.id);
}

/**
 * Takes a removed unit or group out of every alert naming it. An alert left naming neither would
 * cover every unit, so it is switched off instead, dropping what a save switching it off drops.
 * Answers each alert changed and whether it is still on.
 */
export async function forgetScope(
  gone: { unitId: string } | { groupId: string },
): Promise<{ id: string; enabled: boolean }[]> {
  const [field, ref] =
    'unitId' in gone ? (['unitIds', gone.unitId] as const) : (['groupIds', gone.groupId] as const);
  const rows = await db
    .select(columns(alert))
    .from(alert)
    .where(sql`(${alert.units} -> ${field}) ? ${ref}`);
  const changed: { id: string; enabled: boolean }[] = [];
  for (const row of rows) {
    const units = { ...row.units, [field]: row.units[field].filter((one) => one !== ref) };
    const enabled = row.enabled && units.unitIds.length + units.groupIds.length > 0;
    await serially(ALL, () =>
      db.transaction(async () => {
        await db
          .update(alert)
          .set({ units, enabled, updatedAt: new Date() })
          .where(eq(alert.id, row.id));
        if (row.enabled && !enabled) {
          await dropEngine(row.id, false);
          await cancelOwed(firingIdsOf(row.id));
        }
      }),
    );
    changed.push({ id: row.id, enabled });
  }
  return changed;
}

/**
 * Takes a removed zone or zone group out of every zone trigger and filter naming it. A trigger left
 * with no zone has nothing to watch; a filter left with none goes, and the alert it narrowed would
 * then fire everywhere, so either way the alert is switched off, dropping what a save switching it
 * off drops. Answers each alert changed and whether it is still on.
 * Runs inside the caller's `serially` and transaction, the delete it follows, so the zone and the
 * alerts naming it go together.
 */
export async function forgetZone(
  gone: { zoneId: string } | { groupId: string },
): Promise<{ id: string; enabled: boolean }[]> {
  const [field, ref] =
    'zoneId' in gone ? (['zoneIds', gone.zoneId] as const) : (['groupIds', gone.groupId] as const);
  const rows = await db
    .select(columns(alert))
    .from(alert)
    .where(sql`${alert.trigger}->>'kind' = 'zone' or ${alert.filters} @> '[{"kind":"zone"}]'`);
  const names = (one: AlertCondition | AlertFilter) =>
    one.kind === 'zone' && one[field].includes(ref);
  const strip = <T extends AlertCondition | AlertFilter>(one: T): T =>
    one.kind === 'zone' ? { ...one, [field]: one[field].filter((id) => id !== ref) } : one;
  const namesAny = (one: { zoneIds: string[]; groupIds: string[] }) =>
    one.zoneIds.length + one.groupIds.length > 0;
  const changed: { id: string; enabled: boolean }[] = [];
  for (const row of rows) {
    if (!names(row.trigger) && !row.filters.some(names)) continue;
    const trigger = strip(row.trigger);
    const stripped = row.filters.map(strip);
    const filters = stripped.filter((one) => one.kind !== 'zone' || namesAny(one));
    const enabled =
      row.enabled &&
      (trigger.kind !== 'zone' || namesAny(trigger)) &&
      filters.length === stripped.length;
    const now = new Date();
    /// As an edit of the condition: it listens from now, and an episode open under the old one ends.
    await db
      .update(alert)
      .set({ trigger, filters, enabled, updatedAt: now, triggerEditedAt: now })
      .where(eq(alert.id, row.id));
    await dropEngine(row.id, false);
    if (row.enabled && !enabled) await cancelOwed(firingIdsOf(row.id));
    changed.push({ id: row.id, enabled });
  }
  return changed;
}
