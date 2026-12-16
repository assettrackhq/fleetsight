// The three canned questions the console once asked — trips, utilization, camera health — written
// as specs over the fleet catalog. Nothing asks them any more; a saved report kept in that form is
// read through here as the template it always meant, and the starter templates were seeded from it.

import { DAY_MS } from '@fleetsight-core/contract';
import { columnIn } from '../catalog.js';
import { dayOf } from '../day.js';
import type { Column, Condition, Metric, ReportSpec } from '../spec.js';
import { FLEET_CATALOG, type FleetSource } from './catalog.js';

export const TEMPLATES = ['trips', 'utilization', 'camera_health'] as const;
export type Template = (typeof TEMPLATES)[number];
export type Group = 'day' | 'unit';
export type Query = {
  template: Template;
  from: string;
  to: string;
  unitIds: string[];
  /// Unit groups, which the install reads as their members on the day; this file cannot.
  groupIds?: string[];
  groupBy: Group;
  columns: string[];
};

const TRIP: Condition[] = [{ field: 'kind', op: '=', value: 'trip' }];
const IDLE: Condition[] = [{ field: 'kind', op: '=', value: 'idle' }];

const PRESET_SOURCE: Record<Template, FleetSource> = {
  trips: 'trips',
  utilization: 'trips',
  camera_health: 'health',
};

/**
 * What each of the three templates measures. Written as metrics rather than as three hand-rolled row
 * builders, so the only way to change a number is to change the question.
 *
 * Idling is the window's idle spans, not the idle inside a trip: that is why both kinds of interval
 * come out of the `trips` source and every driving measure carries `where: TRIP`.
 */
const METRICS: Record<Template, Metric[]> = {
  trips: [],
  utilization: [
    {
      field: 'day',
      agg: 'countDistinct',
      as: 'days',
      label: 'Days used',
      where: TRIP,
      align: 'right',
    },
    { field: 'began', agg: 'count', as: 'trips', label: 'Trips', where: TRIP, align: 'right' },
    { field: 'distanceKm', agg: 'sum', where: TRIP },
    { field: 'durationMin', agg: 'sum', as: 'drivingMin', label: 'Driving', where: TRIP },
    { field: 'durationMin', agg: 'sum', as: 'idleMin', label: 'Idling', where: IDLE },
    { field: 'began', agg: 'min', as: 'firstMove', label: 'First move', where: TRIP },
    { field: 'ended', agg: 'max', as: 'lastMove', label: 'Last move', where: TRIP },
  ],
  camera_health: [
    { field: 'onlineHours', agg: 'sum' },
    { field: 'windowHours', agg: 'sum' },
    { field: 'clips', agg: 'sum' },
    { field: 'events', agg: 'sum' },
    { field: 'dataBytes', agg: 'sum' },
  ],
};

const PRESET_COLUMNS: Record<Template, string[]> = {
  trips: [
    'unit',
    'began',
    'ended',
    'distanceKm',
    'durationMin',
    'idleMin',
    'maxSpeedKmh',
    'events',
  ],
  utilization: [
    'unit',
    'days',
    'trips',
    'distanceKm',
    'drivingMin',
    'idleMin',
    'idleShare',
    'firstMove',
    'lastMove',
  ],
  camera_health: [
    'unit',
    'onlineShare',
    'quietHours',
    'clips',
    'events',
    'cameraStatus',
    'cameraReason',
    'dataBytes',
    'lastSeen',
  ],
};

/// Every column each template can answer with, worked out from the templates themselves.
const CATALOG: Record<Template, Column[]> = {
  trips: PRESET_COLUMNS.trips.map((key) => columnIn(FLEET_CATALOG, 'trips', METRICS.trips, key)),
  utilization: PRESET_COLUMNS.utilization.map((key) =>
    columnIn(FLEET_CATALOG, 'trips', METRICS.utilization, key),
  ),
  camera_health: PRESET_COLUMNS.camera_health.map((key) =>
    columnIn(FLEET_CATALOG, 'health', METRICS.camera_health, key),
  ),
};

export function normalize(value: unknown): Query | null {
  const body = (typeof value === 'object' && value !== null ? value : {}) as Record<
    string,
    unknown
  >;
  const template = TEMPLATES.find((one) => one === body.template);
  if (!template) return null;

  const from = dayOf(body.from);
  const to = dayOf(body.to);
  if (!from || !to || to.at + DAY_MS <= from.at) return null;

  const groupBy: Group | null =
    body.groupBy === 'day' || body.groupBy === 'unit' ? body.groupBy : null;
  if (!groupBy) return null;

  const rawIds = body.unitIds;
  if (!Array.isArray(rawIds) || !rawIds.every((id) => typeof id === 'string')) return null;

  const asked = Array.isArray(body.columns)
    ? body.columns.filter((key): key is string => typeof key === 'string')
    : [];
  const catalog = CATALOG[template];
  const kept = catalog.filter((column) => asked.includes(column.key));
  const groupIds = Array.isArray(body.groupIds)
    ? body.groupIds.filter((id): id is string => typeof id === 'string')
    : [];
  return {
    template,
    from: from.day,
    to: to.day,
    unitIds: rawIds as string[],
    ...(groupIds.length > 0 ? { groupIds } : {}),
    groupBy,
    columns: (kept.length > 0 ? kept : catalog).map((column) => column.key),
  };
}

/// The console's three questions, written as specs. One compiler runs them and whatever an agent
/// asks, so a saved report and an agent's report cannot disagree about what "idle" means. `units` is
/// the scope with its groups read, which only the caller can do; undefined is every unit.
export function specOf(
  q: Query,
  units: string[] | undefined = q.unitIds.length > 0 ? q.unitIds : undefined,
): ReportSpec {
  const source = PRESET_SOURCE[q.template];
  const byDay = q.groupBy === 'day';
  const filter: Condition[] = units ? [{ field: 'unitId', op: 'in', value: [...units] }] : [];

  if (q.template === 'trips') {
    return {
      source,
      window: { from: q.from, to: q.to },
      filter: [...filter, ...TRIP],
      groupBy: [],
      metrics: [],
      columns: q.columns,
      sort: byDay ? [{ by: 'began' }, { by: 'unit' }] : [{ by: 'unit' }, { by: 'began' }],
    };
  }

  return {
    source,
    window: { from: q.from, to: q.to },
    filter,
    groupBy: byDay ? ['unit', 'day'] : ['unit'],
    metrics: METRICS[q.template],
    columns: byDay ? ['day', ...q.columns] : q.columns,
    dense: true,
  };
}
