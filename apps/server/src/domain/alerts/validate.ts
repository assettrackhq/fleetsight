// An alert body as the row it would save, or the first thing wrong with it as a sentence. Every
// reference it makes (a unit, a group, a person, a sensor) must exist when it is saved.
import {
  ALERT_CLIP_SIDE_MAX_S,
  type AlertAction,
  type AlertBody,
  type AlertCondition,
  type AlertFilter,
  type AlertZone,
  alertBody,
  DIGITAL_TYPES,
  type SensorType,
  SINGLE_TYPES,
} from '@routly/contract';
import { and, inArray, ne, type SQL } from 'drizzle-orm';
import { compile } from 'fleet-telematics-engine';
import type { z } from 'zod';
import { alertExpression } from '../../adapters/engine/index.js';
import { limits } from '../../config/limits.js';
import { db } from '../../db/client.js';
import {
  type AlertRow,
  driver,
  driverGroup,
  unitGroup,
  user,
  vehicle,
  zone,
  zoneGroup,
} from '../../db/schema.js';
import { refusedHost } from '../../infra/outbound.js';
import { CHANNELS_MAX, isChannelNumber, scopeIds } from '../fleet/index.js';
import { sensorsOf } from '../sensors/index.js';
import { hasAlertDriverScope } from './drivers.js';

export type Refusal = { error: string; forbidden?: boolean };

export type Draft = Omit<
  AlertRow,
  'id' | 'createdBy' | 'createdByName' | 'createdAt' | 'updatedAt' | 'triggerEditedAt'
>;

const firstIssue = (error: z.ZodError): string => {
  const issue = error.issues[0];
  if (!issue) return 'not an alert';
  const path = issue.path.join('.');
  return path === '' ? issue.message : `${path}: ${issue.message}`;
};

/// A unit is a vehicle with a camera's ident; a row without one is not in the fleet.
const IS_UNIT = ne(vehicle.ident, '');

/// The ids of `wanted` missing from `table`, first one only.
async function missingOf(
  table: typeof vehicle | typeof unitGroup | typeof user | typeof zone | typeof zoneGroup,
  wanted: string[],
  also?: SQL,
): Promise<string | undefined> {
  const ids = [...new Set(wanted)];
  if (ids.length === 0) return undefined;
  const found = new Set(
    (
      await db
        .select({ id: table.id })
        .from(table)
        .where(and(inArray(table.id, ids), also))
    ).map((r) => r.id),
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

/// The engine reads a window and has no "not", so outside one is the window the other way round,
/// which only every day can say.
/// A window past midnight is read on each moment's own weekday, so Monday 22:00 to 06:00 would
/// hold early Monday, not early Tuesday: only every day reads it as meant.
function scheduleError(where: string, one: AlertCondition | AlertFilter): string | undefined {
  if (one.kind !== 'schedule') return undefined;
  if (one.from === one.to) return `${where}: a window ends after it starts`;
  const everyDay = new Set(one.days).size === 7;
  if (one.from > one.to && !everyDay) return `${where}: a window past midnight goes with every day`;
  if (one.inside) return undefined;
  if (!everyDay) return `${where}: outside a window goes with every day`;
  if (one.from === '00:00' && one.to === '24:00') return `${where}: the whole day has no outside`;
  return undefined;
}

/// The sensor names the covered units have, each with whether every sensor of that name is on or
/// off; read only when a condition names one.
async function sensorNamesOf(units: AlertBody['units']): Promise<Map<string, boolean>> {
  const scope = await scopeIds(units?.unitIds, units?.groupIds);
  const ids = (
    await db
      .select({ id: vehicle.id })
      .from(vehicle)
      .where(and(IS_UNIT, scope && inArray(vehicle.id, scope)))
  ).map((r) => r.id);
  const names = new Map<string, boolean>();
  for (const defs of (await sensorsOf(ids)).values())
    for (const def of defs)
      names.set(
        def.name,
        (names.get(def.name) ?? true) && DIGITAL_TYPES.includes(def.type as SensorType),
      );
  return names;
}

async function zoneError(where: string, one: AlertZone): Promise<string | undefined> {
  if (one.zoneIds.length + one.groupIds.length === 0)
    return `${where}: a zone condition needs a zone or a zone group`;
  const most = limits.alertParts.zones;
  if (one.zoneIds.length > most || one.groupIds.length > most)
    return `${where}: at most ${most} zone ids and ${most} zone group ids`;
  const noZone = await missingOf(zone, one.zoneIds);
  if (noZone) return `${where}.zoneIds: no zone with id ${noZone}`;
  const noGroup = await missingOf(zoneGroup, one.groupIds);
  if (noGroup) return `${where}.groupIds: no zone group with id ${noGroup}`;
  return undefined;
}

const uniqueZone = <T extends AlertCondition | AlertFilter>(one: T): T =>
  one.kind === 'zone'
    ? { ...one, zoneIds: [...new Set(one.zoneIds)], groupIds: [...new Set(one.groupIds)] }
    : one;

async function conditionError(
  where: string,
  one: AlertCondition | AlertFilter,
  sensorNames: () => Promise<Map<string, boolean>>,
): Promise<string | undefined> {
  const schedule = scheduleError(where, one);
  if (schedule) return schedule;
  if (one.kind === 'zone') return zoneError(where, one);
  if (one.kind === 'event' && one.types.length > limits.alertParts.types)
    return `${where}: at most ${limits.alertParts.types} event types`;
  if (one.kind === 'speed' || one.kind === 'sensor') {
    const range = rangeError(where, one);
    if (range) return range;
  }
  if (one.kind === 'sensor') {
    if (one.sensor.includes(']')) return `${where}: a sensor name with ] cannot be read`;
    const single = SINGLE_TYPES.includes(one.sensor as SensorType);
    const digital = single
      ? DIGITAL_TYPES.includes(one.sensor as SensorType)
      : (await sensorNames()).get(one.sensor);
    if (digital === undefined)
      return `${where}: no unit it covers has a sensor named ${one.sensor}`;
    if ((one.test === 'on' || one.test === 'off') && !digital)
      return `${where}: on and off read a digital sensor, and ${one.sensor} is not one`;
  }
  /// The engine is handed what the condition holds on; one it cannot read would never fire.
  const expr = one.kind === 'speed' || one.kind === 'sensor' ? alertExpression(one) : undefined;
  if (expr)
    try {
      compile(expr, 'selector');
    } catch (err) {
      return `${where}: ${err instanceof Error ? err.message : 'cannot be read'}`;
    }
  return undefined;
}

/// What a video, an image or a webhook can never do, whoever it reaches.
function mediaError(where: string, one: AlertAction): string | undefined {
  if (one.kind === 'video' || one.kind === 'image') {
    if (!one.channels.every(isChannelNumber))
      return `${where}: a channel is a number from 1 to ${CHANNELS_MAX}`;
    if (one.kind === 'image') return undefined;
    if (one.beforeS + one.afterS === 0)
      return `${where}: a clip needs seconds before or after the moment`;
    if (one.beforeS > ALERT_CLIP_SIDE_MAX_S || one.afterS > ALERT_CLIP_SIDE_MAX_S)
      return `${where}: at most ${ALERT_CLIP_SIDE_MAX_S} seconds before and ${ALERT_CLIP_SIDE_MAX_S} seconds after`;
    return undefined;
  }
  if (one.kind !== 'webhook') return undefined;
  if (!one.url) return `${where}: a webhook needs its url`;
  const url = URL.parse(one.url);
  if (url?.protocol !== 'https:') return `${where}: a webhook url is https`;
  if (url.username || url.password) return `${where}: a webhook url carries no credentials`;
  if (refusedHost(url.hostname)) return `${where}: a webhook may not reach a private address`;
  return undefined;
}

async function actionError(where: string, one: AlertAction): Promise<string | undefined> {
  if (one.kind === 'video' || one.kind === 'image' || one.kind === 'webhook')
    return mediaError(where, one);
  const addresses = one.kind === 'email' ? (one.addresses ?? []) : [];
  if (addresses.length > limits.alertParts.addresses)
    return `${where}: at most ${limits.alertParts.addresses} addresses`;
  const people = one.kind === 'task' ? (one.assignee ? [one.assignee] : []) : one.to.userIds;
  const missing = await missingOf(user, people);
  if (missing) return `${where}: no person with id ${missing}`;
  if (one.kind === 'task') return undefined;
  const anyone =
    one.to.userIds.length > 0 ||
    one.to.roles.length > 0 ||
    one.to.groupPeople ||
    addresses.length > 0;
  return anyone ? undefined : `${where}: ${one.kind} needs somebody to reach`;
}

const normalAction = (one: AlertAction): AlertAction => {
  if (one.kind === 'email') return { ...one, addresses: one.addresses ?? [] };
  if (one.kind === 'video' || one.kind === 'image')
    return { ...one, channels: [...new Set(one.channels)].sort((a, b) => a - b) };
  if (one.kind === 'webhook' && one.url) return { ...one, url: new URL(one.url).href };
  return one;
};

/** True when an action pulls footage from a unit's SD card, which needs sd.request. */
export const pullsFootage = (actions: unknown): boolean =>
  Array.isArray(actions) && actions.some((one) => one?.kind === 'video' || one?.kind === 'image');

/** The body as the columns it saves, or the first refusal. */
export async function draftOf(body: unknown): Promise<Draft | Refusal> {
  const parsed = alertBody.safeParse(body);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const data = parsed.data;
  const name = data.name.trim();
  if (name.length === 0 || name.length > limits.text.longestName)
    return { error: `an alert's name is 1 to ${limits.text.longestName} characters` };

  const drivers = data.units?.driverIds ?? [];
  const groups = data.units?.driverGroupIds ?? [];
  const units = {
    unitIds: [...new Set(data.units?.unitIds ?? [])],
    groupIds: [...new Set(data.units?.groupIds ?? [])],
    ...(drivers.length ? { driverIds: [...new Set(drivers)] } : {}),
    ...(groups.length ? { driverGroupIds: [...new Set(groups)] } : {}),
  };
  const most = limits.alertParts;
  if (units.unitIds.length > most.units || units.groupIds.length > most.units)
    return { error: `units: at most ${most.units} unit ids and ${most.units} group ids` };
  const filters = (data.filters ?? []).map(uniqueZone);
  const trigger = uniqueZone(data.trigger);
  if (hasAlertDriverScope(units)) {
    const supported = trigger.kind === 'speed' || trigger.kind === 'sensor';
    if (!supported)
      return { error: 'units: a driver scope needs a supported speed or sensor alert' };
    if (drivers.length > most.units || groups.length > most.units)
      return {
        error: `units: at most ${most.units} driver ids and ${most.units} driver group ids`,
      };
    const [liveDrivers, namedGroups] = await Promise.all([
      db.select({ id: driver.id }).from(driver).where(inArray(driver.id, drivers)),
      db.select({ id: driverGroup.id }).from(driverGroup).where(inArray(driverGroup.id, groups)),
    ]);
    const missingDriver = drivers.find((id) => !liveDrivers.some((row) => row.id === id));
    if (missingDriver) return { error: `units.driverIds: no driver with id ${missingDriver}` };
    const missingGroup = groups.find((id) => !namedGroups.some((row) => row.id === id));
    if (missingGroup)
      return { error: `units.driverGroupIds: no driver group with id ${missingGroup}` };
  }
  if (filters.length > most.filters) return { error: `filters: at most ${most.filters}` };
  if (data.actions.length > most.actions) return { error: `actions: at most ${most.actions}` };
  const noUnit = await missingOf(vehicle, units.unitIds, IS_UNIT);
  if (noUnit) return { error: `units.unitIds: no unit with id ${noUnit}` };
  const noGroup = await missingOf(unitGroup, units.groupIds);
  if (noGroup) return { error: `units.groupIds: no unit group with id ${noGroup}` };

  let names: Promise<Map<string, boolean>> | undefined;
  const sensorNames = () => {
    names ??= sensorNamesOf(units);
    return names;
  };
  const checks: [string, AlertCondition | AlertFilter][] = [
    ['trigger', trigger],
    ...filters.map((one, i): [string, AlertFilter] => [`filters.${i}`, one]),
  ];
  for (const [where, one] of checks) {
    const wrong = await conditionError(where, one, sensorNames);
    if (wrong) return { error: wrong };
  }
  const moment = data.trigger.kind === 'event' || data.trigger.kind === 'camera';
  const unread = filters.findIndex(
    (one) => one.kind !== 'schedule' && one.kind !== 'zone' && !moment,
  );
  if (unread >= 0)
    return {
      error: `filters.${unread}: a speed or sensor filter goes with an event or camera trigger only`,
    };
  const doubled = filters.findIndex((one) => one.kind === 'zone');
  if (trigger.kind === 'zone' && doubled >= 0)
    return { error: `filters.${doubled}: a zone trigger takes no zone filter` };

  /// The connectivity monitor calls a unit lost after the install's silence, for every alert alike.
  if (data.trigger.kind === 'connection') {
    if ((data.timing?.forAtLeastS ?? 0) > 0 || (data.timing?.ignoreUnderS ?? 0) > 0)
      return {
        error: "timing: a connection is lost after the install's silence and does not hold",
      };
    if (filters.length > 0) return { error: 'filters: a connection takes no filters' };
  }
  const edges = [...new Set(data.edges ?? (['start'] as const))];
  const event = data.trigger.kind === 'event';
  if (event && edges.includes('end'))
    return { error: 'edges: an event is a moment and has no end' };
  const timed = (data.timing?.forAtLeastS ?? 0) > 0 || (data.timing?.ignoreUnderS ?? 0) > 0;
  if (event && timed) return { error: 'timing: an event is a moment and does not hold or break' };
  /// The camera says when a reason begins and clears; nothing times it in between.
  if (data.trigger.kind === 'camera' && timed)
    return { error: 'timing: a camera reports its reasons and does not hold or break' };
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
    trigger,
    filters,
    timing: {
      forAtLeastS: data.timing?.forAtLeastS ?? 0,
      ignoreUnderS: data.timing?.ignoreUnderS ?? 0,
      cooldownMin: data.timing?.cooldownMin ?? 0,
      capPerDay: data.timing?.capPerDay ?? null,
    },
    edges,
    actions: data.actions.map(normalAction),
    activeFrom,
    activeTo,
  };
}
