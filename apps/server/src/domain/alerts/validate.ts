// An alert body as the row it would save, or the first thing wrong with it as a sentence. Every
// reference it makes (a unit, a group, a person, a sensor) must exist when it is saved.
import {
  type AlertAction,
  type AlertBody,
  type AlertCondition,
  type AlertFilter,
  alertBody,
  type SensorType,
  SINGLE_TYPES,
} from '@fleetsight-core/contract';
import { inArray, ne } from 'drizzle-orm';
import type { z } from 'zod';
import { limits } from '../../config/limits.js';
import { db } from '../../db/client.js';
import { type AlertRow, unitGroup, user, vehicle } from '../../db/schema.js';
import { scopeIds } from '../fleet/index.js';
import { sensorsOf } from '../sensors/index.js';

export type Refusal = { error: string };

export type Draft = Omit<
  AlertRow,
  'id' | 'createdBy' | 'createdByName' | 'createdAt' | 'updatedAt'
>;

const firstIssue = (error: z.ZodError): string => {
  const issue = error.issues[0];
  if (!issue) return 'not an alert';
  const path = issue.path.join('.');
  return path === '' ? issue.message : `${path}: ${issue.message}`;
};

/// The ids of `wanted` missing from `table`, first one only.
async function missingOf(
  table: typeof vehicle | typeof unitGroup | typeof user,
  wanted: string[],
): Promise<string | undefined> {
  const ids = [...new Set(wanted)];
  if (ids.length === 0) return undefined;
  const found = new Set(
    (await db.select({ id: table.id }).from(table).where(inArray(table.id, ids))).map((r) => r.id),
  );
  return ids.find((id) => !found.has(id));
}

/// A range test names the bounds it reads and no others; `between` holds strictly inside them.
function rangeError(
  where: string,
  one: { test: string; above?: number; below?: number; by?: number },
): string | undefined {
  const needs = {
    above: one.test === 'above' || one.test === 'between',
    below: one.test === 'below' || one.test === 'between',
    by: one.test === 'changed',
  };
  for (const field of ['above', 'below', 'by'] as const) {
    if (needs[field] && one[field] === undefined) return `${where}: ${one.test} needs ${field}`;
    if (!needs[field] && one[field] !== undefined) return `${where}: ${one.test} takes no ${field}`;
  }
  if (one.by !== undefined && one.by <= 0) return `${where}: by is above zero`;
  if (one.test === 'between' && (one.above as number) >= (one.below as number))
    return `${where}: between needs above under below`;
  return undefined;
}

/// Phase one leaves these to the engine release that reads a time zone and reports silence.
function heldBack(where: string, kind: string): string | undefined {
  if (kind === 'schedule')
    return `${where}: a schedule is not available yet; it waits for the engine to read the install's time zone`;
  if (kind === 'connection')
    return `${where}: a connection condition is not available yet; it waits for the engine to report a unit gone quiet`;
  return undefined;
}

/// The sensor names the covered units have, read only when a condition names one.
async function sensorNamesOf(units: AlertBody['units']): Promise<Set<string>> {
  const scope = await scopeIds(units?.unitIds, units?.groupIds);
  const ids =
    scope ??
    (await db.select({ id: vehicle.id }).from(vehicle).where(ne(vehicle.ident, ''))).map(
      (r) => r.id,
    );
  const names = new Set<string>();
  for (const defs of (await sensorsOf(ids)).values()) for (const def of defs) names.add(def.name);
  return names;
}

async function conditionError(
  where: string,
  one: AlertCondition | AlertFilter,
  sensorNames: () => Promise<Set<string>>,
): Promise<string | undefined> {
  const held = heldBack(where, one.kind);
  if (held) return held;
  if (one.kind === 'speed' || one.kind === 'sensor') {
    const range = rangeError(where, one);
    if (range) return range;
  }
  if (one.kind === 'sensor') {
    if (SINGLE_TYPES.includes(one.sensor as SensorType)) return undefined;
    if (!(await sensorNames()).has(one.sensor))
      return `${where}: no unit it covers has a sensor named ${one.sensor}`;
  }
  return undefined;
}

async function actionError(where: string, one: AlertAction): Promise<string | undefined> {
  const texts =
    one.kind === 'task' ? [one.note] : one.kind === 'email' ? [one.subject, one.body] : [];
  if (texts.some((text) => text.length > limits.text.note))
    return `${where}: a template is at most ${limits.text.note} characters`;
  const people = one.kind === 'task' ? (one.assignee ? [one.assignee] : []) : one.to.userIds;
  const missing = await missingOf(user, people);
  if (missing) return `${where}: no person with id ${missing}`;
  if (one.kind === 'task') return undefined;
  const anyone =
    one.to.userIds.length > 0 ||
    one.to.roles.length > 0 ||
    one.to.groupPeople ||
    (one.kind === 'email' && one.addresses.length > 0);
  return anyone ? undefined : `${where}: ${one.kind} needs somebody to reach`;
}

/** The body as the columns it saves, or the first refusal. */
export async function draftOf(body: unknown): Promise<Draft | Refusal> {
  const parsed = alertBody.safeParse(body);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const data = parsed.data;
  const name = data.name.trim();
  if (name.length === 0 || name.length > limits.text.longestName)
    return { error: `an alert's name is 1 to ${limits.text.longestName} characters` };

  const units = {
    unitIds: [...new Set(data.units?.unitIds ?? [])],
    groupIds: [...new Set(data.units?.groupIds ?? [])],
  };
  const noUnit = await missingOf(vehicle, units.unitIds);
  if (noUnit) return { error: `units.unitIds: no unit with id ${noUnit}` };
  const noGroup = await missingOf(unitGroup, units.groupIds);
  if (noGroup) return { error: `units.groupIds: no unit group with id ${noGroup}` };

  let names: Promise<Set<string>> | undefined;
  const sensorNames = () => {
    names ??= sensorNamesOf(units);
    return names;
  };
  const filters = data.filters ?? [];
  const checks: [string, AlertCondition | AlertFilter][] = [
    ['trigger', data.trigger],
    ...filters.map((one, i): [string, AlertFilter] => [`filters.${i}`, one]),
  ];
  for (const [where, one] of checks) {
    const wrong = await conditionError(where, one, sensorNames);
    if (wrong) return { error: wrong };
  }

  const edges = [...new Set(data.edges ?? (['start'] as const))];
  if (data.trigger.kind === 'event' && edges.includes('end'))
    return { error: 'edges: an event is a moment and has no end' };
  for (const [i, one] of data.actions.entries()) {
    const wrong = await actionError(`actions.${i}`, one);
    if (wrong) return { error: wrong };
  }

  const activeFrom = data.activeFrom ? new Date(data.activeFrom) : null;
  const activeTo = data.activeTo ? new Date(data.activeTo) : null;
  if (activeFrom && activeTo && activeFrom >= activeTo)
    return { error: 'activeTo: the end comes after activeFrom' };

  return {
    name,
    enabled: data.enabled ?? true,
    level: data.level,
    units,
    trigger: data.trigger,
    filters,
    timing: {
      forAtLeastS: data.timing?.forAtLeastS ?? 0,
      ignoreUnderS: data.timing?.ignoreUnderS ?? 0,
      cooldownMin: data.timing?.cooldownMin ?? 0,
      capPerDay: data.timing?.capPerDay ?? null,
    },
    edges,
    actions: data.actions,
    activeFrom,
    activeTo,
  };
}
