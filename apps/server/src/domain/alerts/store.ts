// Alerts as a fleet keeps them, and the firings they leave. A save replaces the whole alert and acts
// from the next batch on: nothing already stored fires because an alert changed.

import './trash.js';
import { isDeepStrictEqual } from 'node:util';
import type { Alert, AlertCondition, AlertFilter, AlertFiring } from '@fleetsight/contract';
import { asc, count, desc, eq, inArray, max, sql } from 'drizzle-orm';
import { alertSlug, serially } from '../../adapters/engine/index.js';
import { columns, db } from '../../db/client.js';
import {
  type AlertRow,
  alert,
  alertAction,
  alertFiring,
  calcState,
  interval,
  vehicle,
} from '../../db/schema.js';
import { newLowerId } from '../../infra/id.js';
import type { Actor } from '../core/index.js';
import { putInTrash } from '../trash/index.js';
import { cancelOwed } from './act.js';
import { endpointOf } from './endpoints.js';
import { draftOf, type Refusal } from './validate.js';

const iso = (at: Date | null) => at?.toISOString() ?? null;

function alertOf(row: AlertRow, lastFiredAt: Date | null): Alert {
  return {
    id: row.id,
    name: row.name,
    enabled: row.enabled,
    level: row.level,
    units: row.units,
    trigger: row.trigger,
    filters: row.filters,
    timing: row.timing,
    edges: row.edges,
    actions: row.actions,
    activeFrom: iso(row.activeFrom),
    activeTo: iso(row.activeTo),
    lastFiredAt: iso(lastFiredAt),
    createdBy: row.createdBy,
    createdByName: row.createdByName,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function lastFired(ids: string[]): Promise<Map<string, Date>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .select({ id: alertFiring.alertId, at: max(alertFiring.at) })
    .from(alertFiring)
    .where(inArray(alertFiring.alertId, ids))
    .groupBy(alertFiring.alertId);
  return new Map(rows.flatMap((r) => (r.at && r.id ? [[r.id, r.at] as const] : [])));
}

/// Outside addresses and webhook URLs are for whoever may change alerts: anybody else reads who in
/// the fleet an alert reaches, not who outside it.
export const withoutAddresses = (one: Alert): Alert => ({
  ...one,
  actions: one.actions.map((action) => {
    if (action.kind === 'email') {
      const { addresses: _, ...kept } = action;
      return kept;
    }
    if (action.kind === 'webhook') {
      const { url: _, ...kept } = action;
      return kept;
    }
    return action;
  }),
});

/// A letter's result lists the addresses it went to, outside ones among them; a push's lists the
/// browsers' push endpoints, each enough to tell one person's browser from another.
export const firingWithoutAddresses = (firing: AlertFiring): AlertFiring => ({
  ...firing,
  actions: firing.actions.map((action) => {
    if (!action.result) return action;
    if (action.kind === 'email') {
      const { to: _, done: __, ...kept } = action.result;
      return { ...action, result: kept };
    }
    if (action.kind === 'push') {
      const { done: _, ...kept } = action.result;
      return { ...action, result: kept };
    }
    return action;
  }),
});

/** Every alert by name, each with when it last fired. */
export async function listAlerts(): Promise<Alert[]> {
  const rows = await db.select(columns(alert)).from(alert).orderBy(asc(alert.name));
  const fired = await lastFired(rows.map((r) => r.id));
  return rows.map((row) => alertOf(row, fired.get(row.id) ?? null));
}

export async function getAlert(id: string): Promise<Alert | undefined> {
  const row = (await db.select(columns(alert)).from(alert).where(eq(alert.id, id)))[0];
  return row && alertOf(row, (await lastFired([id])).get(id) ?? null);
}

/**
 * A new alert when `id` is absent, else the alert in place of the old one; undefined when there is
 * no alert under `id`.
 */
export async function saveAlert(
  body: unknown,
  by: Actor,
  id?: string,
): Promise<Alert | Refusal | undefined> {
  const before = id && (await db.select(columns(alert)).from(alert).where(eq(alert.id, id)))[0];
  if (id && !before) return undefined;
  const draft = await draftOf(body);
  if ('error' in draft) return draft;
  for (const one of draft.actions) if (one.kind === 'webhook' && one.url) await endpointOf(one.url);
  if (id && before) {
    const now = new Date();
    /// Switched on again, an alert listens from now: what came while it was off is not news to it.
    const held =
      (before.enabled || !draft.enabled) &&
      (['trigger', 'timing', 'units', 'filters'] as const).every((k) =>
        isDeepStrictEqual(before[k], draft[k]),
      );
    /// In the engine's line: a turn under way would write back the state this drops.
    await serially(() =>
      db.transaction(async () => {
        await db
          .update(alert)
          .set({ ...draft, updatedAt: now, ...(held ? {} : { triggerEditedAt: now }) })
          .where(eq(alert.id, id));
        /// An episode open under the old condition is not one of the new, nor of an alert
        /// switched off.
        if (!held || !draft.enabled) await dropEngine(id, false);
        if (!draft.enabled) await cancelOwed(firingsOf_(id));
      }),
    );
    return (await getAlert(id)) as Alert;
  }
  /// The engine names the alert's calculator `alert-<id>` and takes no capitals.
  const made = newLowerId();
  await db.insert(alert).values({ id: made, ...draft, createdBy: by.id, createdByName: by.name });
  return (await getAlert(made)) as Alert;
}

/**
 * The alert that went to the trash; undefined when there was none. Its firings stay for retention
 * to take and point back at it on a restore, and the actions they still owe are cancelled in the
 * same transaction, so the job never sends one; they stay cancelled after a restore.
 */
export async function deleteAlert(
  id: string,
  by: { id: string | null; name: string } = { id: null, name: '' },
): Promise<Alert | undefined> {
  const found = await getAlert(id);
  if (!found) return undefined;
  await serially(() =>
    db.transaction(async () => {
      await cancelOwed(firingsOf_(id));
      await putInTrash('alert', id, by);
      await dropEngine(id, true);
    }),
  );
  return found;
}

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
    await serially(() =>
      db.transaction(async () => {
        await db
          .update(alert)
          .set({ units, enabled, updatedAt: new Date() })
          .where(eq(alert.id, row.id));
        if (row.enabled && !enabled) {
          await dropEngine(row.id, false);
          await cancelOwed(firingsOf_(row.id));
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
    if (row.enabled && !enabled) await cancelOwed(firingsOf_(row.id));
    changed.push({ id: row.id, enabled });
  }
  return changed;
}

/// The firings an alert left, for a statement to name.
const firingsOf_ = (id: string) =>
  db.select({ id: alertFiring.id }).from(alertFiring).where(eq(alertFiring.alertId, id));

/// What the engine holds for the alert's calculator on every unit, and with `intervals` the
/// episodes it wrote.
async function dropEngine(id: string, intervals: boolean): Promise<void> {
  const slug = alertSlug(id);
  await db.delete(calcState).where(eq(calcState.name, `interval:${slug}`));
  if (intervals) await db.delete(interval).where(eq(interval.type, slug));
}

/**
 * Firings newest first, of one alert or of all, each with its actions in their order. The alert
 * and the unit are named as they are now, or as they were when it fired once either is gone.
 */
export async function firingsOf(
  alertIdOrAll: string | null,
  { offset, limit }: { offset: number; limit: number },
): Promise<{ firings: AlertFiring[]; total: number }> {
  const where = alertIdOrAll ? eq(alertFiring.alertId, alertIdOrAll) : undefined;
  const [rows, [counted]] = await Promise.all([
    db
      .select({
        ...columns(alertFiring),
        alertNow: alert.name,
        unitNow: vehicle.name,
      })
      .from(alertFiring)
      .leftJoin(alert, eq(alert.id, alertFiring.alertId))
      .leftJoin(vehicle, eq(vehicle.id, alertFiring.vehicleId))
      .where(where)
      .orderBy(desc(alertFiring.at), desc(alertFiring.id))
      .offset(offset)
      .limit(limit),
    db.select({ n: count() }).from(alertFiring).where(where),
  ]);
  const actions =
    rows.length === 0
      ? []
      : await db
          .select(columns(alertAction))
          .from(alertAction)
          .where(
            inArray(
              alertAction.firingId,
              rows.map((r) => r.id),
            ),
          )
          .orderBy(asc(alertAction.index));
  return {
    total: counted?.n ?? 0,
    firings: rows.map((row) => ({
      id: row.id,
      alertId: row.alertId,
      alertName: row.alertNow ?? row.alertName,
      unitId: row.vehicleId,
      unitName: row.unitNow ?? row.unitName,
      at: row.at.toISOString(),
      edge: row.edge,
      status: row.status,
      trigger: row.trigger,
      actions: actions
        .filter((one) => one.firingId === row.id)
        .map((one) => ({
          index: one.index,
          kind: one.kind,
          status: one.status,
          tries: one.tries,
          result: one.result,
          error: one.error,
          updatedAt: one.updatedAt.toISOString(),
        })),
    })),
  };
}
