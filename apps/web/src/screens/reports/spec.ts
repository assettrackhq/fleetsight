// A template as the builder's rows edit it: the columns a person may pick for its grouping, what a
// change of grouping or source does to the columns already picked, and the spec a run is sent.
// Everything is checked against the field catalogue the server sends, never a list kept here.

import { NO_PLACE } from '@routly/contract';
import type { ReportTemplate, SpecCondition, SpecField, SpecMetric } from '@/api';
import { m } from '@/paraglide/messages.js';
import { isCondition } from '../unit/general/data/filters';

const SOURCE_LABEL: Record<string, string> = {
  trips: m.common_term_trips(),
  events: m.common_term_events(),
  media: m.reports_term_video_clips(),
  units: m.common_term_units(),
  health: m.reports_term_camera_health(),
  zoneVisits: m.reports_term_zone_visits(),
  stops: m.reports_term_stops(),
};
export const sourceLabel = (source: string) => SOURCE_LABEL[source] ?? source;

const TRIP: SpecCondition = { field: 'kind', op: '=', value: 'trip' };
const TIMES = ['day', 'week', 'month'] as const;
const TIME_LABEL: Record<string, string> = {
  day: m.common_term_day(),
  week: m.common_term_week(),
  month: m.common_term_month(),
};
/** Grouped by place, a report starts as the ten densest places, without the events that have none. */
const PLACED: SpecCondition = { field: 'place', op: '!=', value: NO_PLACE };
const DENSEST = 10;
const isPlaced = (c: SpecCondition) =>
  c.field === PLACED.field && c.op === PLACED.op && c.value === PLACED.value;
/** The unit is the scope's, so neither its id nor its groups list is a column of a row. */
const SCOPE_KEYS = new Set(['unitId', 'unitGroup']);
/** The column a count of rows takes. */
const COUNT = 'rows';

export type Column = { key: string; label: string };

const aliasOf = (metric: SpecMetric) => metric.as ?? metric.field;
const isTime = (value: string) => TIMES.some((t) => t === value);
export const isGrouped = (spec: ReportTemplate) =>
  (spec.groupBy?.length ?? 0) > 0 || (spec.metrics?.length ?? 0) > 0;

/** What a new report, or one moved to another source, starts as. */
export function startOf(source: string, fields: SpecField[]): ReportTemplate {
  if (source === 'trips')
    return {
      source,
      filter: [TRIP],
      columns: ['unit', 'began', 'ended', 'distanceKm', 'durationMin'],
      sort: [{ by: 'began' }],
      totals: true,
    };
  const keys = fields.filter((f) => !SCOPE_KEYS.has(f.key)).map((f) => f.key);
  return { source, columns: keys.slice(0, 6) };
}

/** none, a time bucket, or the field a template groups by first. */
export function groupingOf(spec: ReportTemplate): string {
  const first = spec.groupBy?.[0];
  if (!first) return 'none';
  if (first.field !== 'day') return first.field;
  return first.granularity && isTime(first.granularity) ? first.granularity : 'day';
}

export function groupingsOf(fields: SpecField[]): Column[] {
  const has = (key: string) => fields.some((f) => f.key === key);
  return [
    { key: 'none', label: m.common_badge_none() },
    ...(has('unitId') ? [{ key: 'unitId', label: m.common_term_unit() }] : []),
    ...(has('unitGroup') ? [{ key: 'unitGroup', label: m.reports_select_unit_group() }] : []),
    ...(has('day') ? TIMES.map((t) => ({ key: t, label: TIME_LABEL[t] ?? t })) : []),
    ...fields
      .filter((f) => f.kind === 'dimension' && !SCOPE_KEYS.has(f.key) && f.key !== 'day')
      .map((f) => ({ key: f.key, label: f.label })),
  ];
}

/** A measure added up when it adds up, else its highest: a top speed summed is no speed. */
export const aggOf = (field: SpecField) =>
  field.shape === 'stamp' || field.additive === false ? 'max' : 'sum';

const measures = (fields: SpecField[]) => fields.filter((f) => f.kind === 'measure');

/**
 * Every column the template may show as it is grouped, picked or not. A grouped row carries its
 * level, the unit's own attributes when the level is the unit, and its metrics; a column the
 * catalogue does not name (a share worked out on the server) is kept under the label the last run
 * gave it.
 */
export function columnsOf(
  spec: ReportTemplate,
  fields: SpecField[],
  labels: Record<string, string> = {},
): Column[] {
  const label = (key: string) =>
    labels[key] ??
    fields.find((f) => f.key === key)?.label ??
    (key === COUNT ? m.common_term_count() : key);
  if (!isGrouped(spec))
    return fields
      .filter((f) => !SCOPE_KEYS.has(f.key))
      .map((f) => ({ key: f.key, label: f.label }));
  const levels = (spec.groupBy ?? []).map((g) => g.field);
  const byUnit = levels.includes('unitId');
  const metrics = spec.metrics ?? [];
  const keys = [
    ...levels.filter((key) => key !== 'unitId'),
    ...(byUnit ? fields.filter((f) => f.kind === 'attr').map((f) => f.key) : []),
    ...metrics.map(aliasOf),
    // A measure a metric already reads under its own name is not offered a second time.
    ...measures(fields)
      .filter((f) => !metrics.some((m) => m.field === f.key))
      .map((f) => f.key),
    COUNT,
  ];
  const own = (spec.columns ?? []).filter((key) => !keys.includes(key));
  return [...new Set([...keys, ...own])].map((key) => ({
    key,
    label: metrics.find((m) => aliasOf(m) === key)?.label ?? label(key),
  }));
}

/** The metric each picked measure column needs in a grouped template; kept ones stay as they are. */
function metricsFor(columns: string[], kept: SpecMetric[], fields: SpecField[]): SpecMetric[] {
  const made = columns.flatMap((key): SpecMetric[] => {
    if (kept.some((m) => aliasOf(m) === key)) return [];
    if (key === COUNT)
      return [{ field: 'unitId', agg: 'count', as: COUNT, label: m.common_term_count() }];
    const field = measures(fields).find((f) => f.key === key);
    return field ? [{ field: key, agg: aggOf(field) }] : [];
  });
  return [...kept, ...made];
}

export function withColumns(
  spec: ReportTemplate,
  columns: string[],
  fields: SpecField[],
): ReportTemplate {
  if (!isGrouped(spec)) return { ...spec, columns };
  return { ...spec, columns, metrics: metricsFor(columns, spec.metrics ?? [], fields) };
}

export function withAgg(spec: ReportTemplate, column: string, agg: string): ReportTemplate {
  return {
    ...spec,
    metrics: (spec.metrics ?? []).map((m) => (aliasOf(m) === column ? { ...m, agg } : m)),
  };
}

/** The column that says how many events a place has: their sum if it is shown, else the count of rows. */
const densityOf = (spec: ReportTemplate): string => {
  const sum = spec.metrics?.find((m) => m.field === 'events' && m.agg === 'sum' && !m.where);
  return sum ? aliasOf(sum) : COUNT;
};

/**
 * The orders grouping by place made. A person may pick the very same one, so what tells them apart is
 * the object; one read back from a saved report counts as picked.
 */
const ranking = new WeakSet<object>();

/** A spec without what grouping by place gave it; a condition a person wrote themselves stays. */
function unplaced(spec: ReportTemplate): ReportTemplate {
  if (groupingOf(spec) !== 'place') return spec;
  const at = spec.filter?.map((c) => isCondition(c) && isPlaced(c)).lastIndexOf(true) ?? -1;
  const filter = spec.filter?.filter((_, i) => i !== at);
  return {
    ...spec,
    filter: filter?.length ? filter : undefined,
    sort: spec.sort?.filter((one) => !ranking.has(one)),
    limit: spec.limit === DENSEST ? undefined : spec.limit,
  };
}

/** The metric behind a grouped column, when it is one a person may re-aggregate. */
export const metricOf = (spec: ReportTemplate, column: string) =>
  spec.metrics?.find(
    (metric) => aliasOf(metric) === column && metric.field !== 'unitId' && !metric.where,
  );

/**
 * Regrouped, the columns follow: ungrouped, a metric becomes the field it read; grouped, a measure
 * becomes its metric, the unit's attributes stay only under the unit, and a sort on a column that
 * went goes with it.
 */
export function withGrouping(
  from: ReportTemplate,
  grouping: string,
  fields: SpecField[],
): ReportTemplate {
  const spec = unplaced(from);
  const { groupBy: _g, metrics: _m, dense: _d, ...rest } = spec;
  const was = spec.columns ?? [];
  const has = (key: string) => fields.some((f) => f.key === key);
  let next: ReportTemplate;
  if (grouping === 'none') {
    const fieldOf = (key: string) => spec.metrics?.find((m) => aliasOf(m) === key)?.field ?? key;
    const columns = [
      ...new Set(was.map(fieldOf).filter((key) => has(key) && !SCOPE_KEYS.has(key))),
    ];
    next = { ...rest, columns };
  } else {
    const time = isTime(grouping);
    const level = time ? 'day' : grouping;
    const groupBy = [
      { field: level, ...(time && grouping !== 'day' ? { granularity: grouping } : {}) },
    ];
    const byUnit = level === 'unitId';
    const attrs = byUnit ? fields.filter((f) => f.kind === 'attr').map((f) => f.key) : [];
    const kept = spec.metrics ?? [];
    const carried = (key: string) =>
      kept.some((m) => aliasOf(m) === key) || measures(fields).some((f) => f.key === key);
    const picked = was.filter((key) => key !== level && (attrs.includes(key) || carried(key)));
    const counted = picked.some((key) => !attrs.includes(key)) ? picked : [...picked, COUNT];
    const columns = [byUnit ? 'unit' : level, ...counted.filter((key) => key !== 'unit')];
    next = {
      ...rest,
      groupBy,
      columns,
      metrics: metricsFor(columns, kept, fields),
      ...(spec.dense ? { dense: true } : {}),
    };
  }
  if (grouping === 'place') {
    const by = densityOf(next);
    const columns = next.columns?.includes(by) ? next.columns : [...(next.columns ?? []), by];
    const densest = { by, dir: 'desc' as const };
    ranking.add(densest);
    return {
      ...withColumns(next, columns, fields),
      filter: [...(next.filter ?? []), PLACED],
      sort: [densest],
      limit: DENSEST,
    };
  }
  const sort = next.sort?.filter((s) => next.columns?.includes(s.by));
  return { ...next, sort: sort?.length ? sort : undefined };
}

/** What a run is sent: a condition still being typed is left out rather than refused. */
export function runnable(spec: ReportTemplate): ReportTemplate {
  const filled = (value: unknown) =>
    value !== '' && value !== undefined && !(Array.isArray(value) && value.length === 0);
  const filter = spec.filter?.filter((c) => !isCondition(c) || filled(c.value));
  return { ...spec, filter: filter?.length ? filter : undefined };
}

export const groupingLabel = (spec: ReportTemplate, fields: SpecField[]) =>
  groupingsOf(fields).find((g) => g.key === groupingOf(spec))?.label ?? groupingOf(spec);

/** How a column's values run, so its sort reads as oldest first or A to Z rather than ascending. */
export function orderingOf(
  spec: ReportTemplate,
  key: string,
  fields: SpecField[],
): 'time' | 'text' | 'number' {
  if (key === 'day') return 'time';
  const metric = spec.metrics?.find((one) => aliasOf(one) === key);
  if (metric?.agg === 'count') return 'number';
  const shape = fields.find((f) => f.key === (metric?.field ?? key))?.shape;
  if (shape === 'stamp') return 'time';
  return shape === 'text' ? 'text' : 'number';
}
