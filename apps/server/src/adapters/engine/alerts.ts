// The calculators an organisation's alerts add to the engine: one per alert with a state trigger, on
// every unit the alert covers. Kept per organisation until one of its alerts changes, as zones are;
// who is in which group is read on every call.

import type { AlertCondition, AlertFilter, AlertUnits, AlertZone } from '@routly/contract';
import { sql } from 'drizzle-orm';
import type { ProfileLayer } from 'fleet-telematics-engine';
import { columns, db, rowsOf } from '../../db/client.js';
import { currentOrg } from '../../db/org.js';
import { type AlertRow, alert } from '../../db/schema.js';
import { placeIds } from './alertZones.js';
import type { CalculatorDocument } from './calculators.js';
import { groupIdsOf } from './zones.js';

export const alertSlug = (id: string) => `alert-${id}`;

export const driverEvidenceKey = (id: string) => `driverScope_${id}`;
export const driverPreviousKey = (id: string) => `driverPreviousScope_${id}`;
/// A synthetic boundary must not make real thresholds active for unrelated or incoming scopes.
export const driverBoundaryKey = 'driverEvidence.boundary';
export const hasAlertDriverScope = (
  scope: Partial<Pick<AlertUnits, 'driverIds' | 'driverGroupIds'>>,
): boolean => (scope.driverIds?.length ?? 0) + (scope.driverGroupIds?.length ?? 0) > 0;

export function scopedAlert(row: AlertRow): boolean {
  return (
    hasAlertDriverScope(row.units) &&
    (row.trigger.kind === 'speed' || row.trigger.kind === 'sensor')
  );
}

/// A place-independent sensor alert, or a driver-scoped speed rule, hears every retained message.
/// The latter leaves the placed thread so its temporal evidence precedes threshold evaluation.
export const isHeard = (
  row: Pick<AlertRow, 'enabled' | 'trigger' | 'filters' | 'units'>,
): boolean =>
  row.enabled &&
  (row.trigger.kind === 'sensor' ||
    (row.trigger.kind === 'speed' && hasAlertDriverScope(row.units ?? {}))) &&
  !row.filters.some((one) => one.kind === 'zone');

/// The alert and the edge a transition of an alert's calculator names.
const TRANSITION = /^alert-([a-z0-9]+):(start|end)$/;
export function alertTransition(type: string): { alertId: string; edge: 'start' | 'end' } | null {
  const found = TRANSITION.exec(type);
  return found?.[1] && found[2] ? { alertId: found[1], edge: found[2] as 'start' | 'end' } : null;
}

/// Where `engineInputs` puts a sensor an alert reads, and its change since the message before, in
/// a fix's `rawData`. Prefixed so a sensor named like a field the engine reads itself (`speed`,
/// `ignition`) is still the sensor.
export const sensorKey = (ref: string) => `sensor:${ref}`;
export const changeKey = (ref: string) => `change:${ref}`;

const cache = new Map<string, { mark: string; rows: AlertRow[] }>();

/// Every alert of the caller's organisation, under the mark `zoneRows` keeps its zones by.
export async function alertRows(): Promise<AlertRow[]> {
  const org = currentOrg();
  const [found] = await rowsOf<{ mark: string | null }>(
    sql`select md5(string_agg(id || ':' || xmin::text, ',' order by id)) as mark from alert`,
  );
  const mark = found?.mark ?? '';
  const held = cache.get(org);
  if (held?.mark === mark) return held.rows;
  const rows = await db.select(columns(alert)).from(alert);
  cache.set(org, { mark, rows });
  return rows;
}

/// The enabled alerts that cover each unit; a unit none covers is absent.
export async function alertsFor(unitIds: string[]): Promise<Map<string, AlertRow[]>> {
  const out = new Map<string, AlertRow[]>();
  if (unitIds.length === 0) return out;
  const rows = (await alertRows()).filter((row) => row.enabled);
  if (rows.length === 0) return out;
  const groups = rows.some((row) => row.units.groupIds.length > 0)
    ? await groupIdsOf(unitIds)
    : new Map<string, string[]>();
  for (const unitId of unitIds) {
    const covering = rows.filter(({ units }) => {
      if (units.unitIds.length === 0 && units.groupIds.length === 0) return true;
      const inGroups = groups.get(unitId) ?? [];
      return units.unitIds.includes(unitId) || units.groupIds.some((g) => inGroups.includes(g));
    });
    if (covering.length > 0) out.set(unitId, covering);
  }
  return out;
}

/// The sensors an alert's trigger reads, by the name or single type it gives.
export function sensorRefs(rows: Pick<AlertRow, 'trigger'>[]): { ref: string; changed: boolean }[] {
  return rows.flatMap(({ trigger }) =>
    trigger.kind === 'sensor' ? [{ ref: trigger.sensor, changed: trigger.test === 'changed' }] : [],
  );
}

const range = (value: string, c: { test: string; above?: number; below?: number }) =>
  c.test === 'above'
    ? `${value} > ${c.above}`
    : c.test === 'below'
      ? `${value} < ${c.below}`
      : `${value} > ${c.above} && ${value} < ${c.below}`;

/** What a speed or sensor trigger holds on, as an engine selector; none for any other trigger. */
export function alertExpression(trigger: AlertCondition): string | undefined {
  if (trigger.kind === 'speed') return range('$speed', trigger);
  if (trigger.kind !== 'sensor') return undefined;
  const value = `$[${sensorKey(trigger.sensor)}]`;
  if (trigger.test === 'on') return `${value} == 1`;
  if (trigger.test === 'off') return `${value} == 0`;
  if (trigger.test === 'changed') return `abs($[${changeKey(trigger.sensor)}]) > ${trigger.by}`;
  return range(value, trigger);
}

type Schedule = Extract<AlertFilter, { kind: 'schedule' }>;
type Selector = CalculatorDocument['selectors'][number];

/**
 * A schedule as the engine's datetime selector, read in the install's zone. The engine has no
 * "not", so outside a window goes as the window from its end round to its start, which holds only
 * for a schedule of every day (`validate` refuses the rest). `24:00` is the end of the day.
 */
export function scheduleSelector(one: Schedule, zone: string): Selector {
  const from = one.from === '00:00' ? undefined : one.from;
  const to = one.to === '24:00' ? undefined : one.to;
  return one.inside
    ? { type: 'datetime', days: one.days, from, to, zone }
    : { type: 'datetime', days: [], from: to, to: from, zone };
}

/// A zone filter as the engine's geofence selector, its groups read through `members`. A filter
/// whose zones expand to none is inside none, which never holds, or outside none, which always does.
export function zoneSelector(
  place: Pick<AlertZone, 'zoneIds' | 'groupIds' | 'inside'>,
  members: Map<string, string[]>,
): Selector {
  return { type: 'geofence', geofences: placeIds(place, members), inside: place.inside };
}

/// The built-in calculator whose episodes a trip, idle or stopped trigger follows.
const FOLLOWS = { trip: 'trip', idle: 'idle', stopped: 'stop' } as const;

/// What an end reports: how long, how far, how fast, and where it began.
const COUNTERS: CalculatorDocument['counters'] = [
  { type: 'duration', as: 'duration' },
  { type: 'distance', as: 'distance' },
  { type: 'parameter', sensor: 'speed', method: 'max', as: 'maxSpeed' },
  { type: 'parameter', sensor: 'lat', method: 'first', as: 'startLat' },
  { type: 'parameter', sensor: 'lon', method: 'first', as: 'startLon' },
];

/// "Longer than" a whole number of seconds, where the engine opens at "at least".
const longerThan = (s: number) => (s > 0 ? s + 1 : 0);

/**
 * An alert's calculator, from the unit's resolved calculators in `base`. A speed or sensor trigger
 * holds on its expression; trip, idle and stopped are the unit's own calculator under the alert's
 * slug, so an episode begins and ends where the unit's trip, idling or stop does, held at least as
 * long as the alert asks, and a stop is not dropped for lasting long. A zone trigger tests its
 * zones, its groups read through `members`. None for a moment trigger.
 */
export function alertCalculator(
  row: Pick<AlertRow, 'name' | 'level' | 'trigger' | 'timing' | 'filters'> &
    Partial<Pick<AlertRow, 'id' | 'units'>>,
  slug: string,
  base: Record<string, CalculatorDocument | undefined>,
  zone: string,
  members: Map<string, string[]> = new Map(),
): CalculatorDocument | undefined {
  const { forAtLeastS, ignoreUnderS } = row.timing;
  const schedules = row.filters.flatMap((one) =>
    one.kind === 'schedule' ? [scheduleSelector(one, zone)] : [],
  );
  const places = row.filters.flatMap((one) =>
    one.kind === 'zone' ? [zoneSelector(one, members)] : [],
  );
  const common = {
    slug,
    name: row.name.slice(0, 120),
    severity: row.level.toUpperCase() as CalculatorDocument['severity'],
    isEnabled: true,
    partitionBy: null,
    counters: COUNTERS,
    notifications: { onStart: { delayS: 0 }, onEnd: {} },
    scoring: null,
  };
  const behavior = {
    minActiveS: longerThan(forAtLeastS),
    maxActiveS: null,
    maxInactiveS: ignoreUnderS,
    minDurationS: 0,
    maxDurationS: null,
    minDistanceKm: null,
  };
  if (row.trigger.kind === 'zone') {
    const ids = placeIds(row.trigger, members);
    if (ids.length === 0) return undefined;
    /// Inside is one episode per zone: the engine partitions by every zone holding the fix, and an
    /// empty list tests the partition's own zone. A zone the alert does not name is dropped when
    /// its transition fires (`placeOf`).
    return row.trigger.inside
      ? {
          ...common,
          partitionBy: { type: 'geofence' },
          selectors: [{ type: 'geofence', geofences: [], inside: true }, ...schedules],
          behavior,
        }
      : {
          ...common,
          selectors: [{ type: 'geofence', geofences: ids, inside: false }, ...schedules],
          behavior,
        };
  }
  const follows = row.trigger.kind in FOLLOWS && FOLLOWS[row.trigger.kind as keyof typeof FOLLOWS];
  if (follows) {
    /// A trip's start fires when it opens, before the engine can know whether its close will drop
    /// it for being too short or too near; only a trip it keeps fires an end.
    const of = base[follows];
    if (!of) return undefined;
    return {
      ...of,
      ...common,
      selectors: [...of.selectors, ...schedules, ...places],
      behavior: {
        ...of.behavior,
        minActiveS: Math.max(of.behavior.minActiveS, longerThan(forAtLeastS)),
        maxInactiveS: Math.max(of.behavior.maxInactiveS, ignoreUnderS),
        maxActiveS: null,
        maxDurationS: null,
      },
    };
  }
  const expr = alertExpression(row.trigger);
  if (!expr) return undefined;
  const scopeId = typeof row.id === 'string' ? row.id : undefined;
  const scoped = hasAlertDriverScope(row.units ?? {}) && scopeId !== undefined;
  return {
    ...common,
    selectors: scoped
      ? [
          { type: 'expression' as const, expr: `$${driverEvidenceKey(scopeId)} > 0` },
          {
            type: 'expression' as const,
            expr: `$[${driverBoundaryKey}] != 1 || $${driverPreviousKey(scopeId)} > 0`,
          },
          { type: 'expression' as const, expr },
          ...schedules,
          ...places,
        ]
      : [
          { type: 'expression' as const, expr: `$[${driverBoundaryKey}] != 1` },
          { type: 'expression' as const, expr },
          ...schedules,
          ...places,
        ],
    behavior,
  };
}

/// The calculators of the alerts covering one unit, as the layer over its own.
export function alertsLayer(
  rows: AlertRow[],
  base: Record<string, CalculatorDocument | undefined>,
  zone: string,
  members: Map<string, string[]> = new Map(),
): ProfileLayer {
  const config: Record<string, CalculatorDocument> = {};
  for (const row of rows) {
    const slug = alertSlug(row.id);
    const made = alertCalculator(row, slug, base, zone, members);
    if (made) config[slug] = made;
  }
  return { scope: 'VEHICLE', id: 'alerts', config };
}
