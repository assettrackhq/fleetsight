import { DAY_MS, dayOf, localAt } from '@routly/contract';
import {
  type Agg,
  aliasOf,
  type Condition,
  type Filter,
  type Granularity,
  type Metric,
  type Op,
  type ReportSpec,
  type Row,
} from '../spec.js';
import { DRIVER_ORIGINAL, DRIVER_WHOLE_MEASURES, driverMatches } from './drivers.js';
import type { Level, Raw } from './types.js';

export type Sort = NonNullable<ReportSpec['sort']>[number];

const same = (left: unknown, right: unknown) =>
  left === right || (left !== undefined && left !== null && String(left) === String(right));

function test(left: unknown, op: Op, right: unknown): boolean {
  /// A field that holds a list (the groups a unit is in) holds when one of its values does, and
  /// `!=` when none of them is the value.
  if (Array.isArray(left)) {
    return op === '!='
      ? left.every((one) => test(one, op, right))
      : left.some((one) => test(one, op, right));
  }
  if (op === 'in') return Array.isArray(right) && right.some((one) => same(left, one));
  if (op === 'contains') {
    return String(left ?? '')
      .toLowerCase()
      .includes(String(right ?? '').toLowerCase());
  }
  if (op === '=') return same(left, right);
  if (op === '!=') return !same(left, right);
  const a = Number(left);
  const b = Number(right);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
  if (op === '>') return a > b;
  if (op === '>=') return a >= b;
  if (op === '<') return a < b;
  return a <= b;
}

/// One node of the tree. A plain condition is a leaf; `all` wants every branch and `any` wants one.
function passes(
  row: Raw,
  node: Filter,
  personal: (row: Raw, field: string, op: Op, value: unknown) => boolean,
): boolean {
  if ('all' in node) return node.all.every((one) => passes(row, one, personal));
  if ('any' in node) return node.any.some((one) => passes(row, one, personal));
  if (node.field.startsWith('driver')) return personal(row, node.field, node.op, node.value);
  return test(row[node.field], node.op, node.value);
}

/// The top of a filter is a list, and a list is `and`.
export const matches = (
  row: Raw,
  filter: Filter[] | undefined,
  personal: (row: Raw, field: string, op: Op, value: unknown) => boolean = driverMatches,
) => (filter ?? []).every((one) => passes(row, one, personal));

export const leavesIn = (node: Filter): Condition[] =>
  'all' in node ? node.all.flatMap(leavesIn) : 'any' in node ? node.any.flatMap(leavesIn) : [node];

export const sum = (values: number[]) => values.reduce((total, one) => total + one, 0);

/// One measure over one slice of the group. An empty slice counts as nothing, which is a 0 for the
/// counting kinds and no answer at all for the rest: a unit that never moved has no first move.
export function aggregate(rows: Raw[], metric: Metric, personal = driverMatches): unknown {
  const picked = metric.where ? rows.filter((row) => matches(row, metric.where, personal)) : rows;
  const presentIn = picked.filter(
    (row) => row[metric.field] !== undefined && row[metric.field] !== null,
  );
  const present = presentIn.map((row) => row[metric.field]);
  if (metric.agg === 'count') {
    // Temporal fragments are views of one source row, not additional records in the same bucket.
    const originals = new Set<unknown>();
    return presentIn.filter((row) => {
      const original = row[DRIVER_ORIGINAL];
      if (original === undefined) return true;
      if (originals.has(original)) return false;
      originals.add(original);
      return true;
    }).length;
  }
  if (metric.agg === 'countDistinct') return new Set(present.map(String)).size;
  /// Not a measure of the group but a value out of it, so the rows are read in the order the
  /// dataset handed them over and nothing is converted to a number on the way.
  if (metric.agg === 'first') return present[0];
  if (metric.agg === 'last') return present[present.length - 1];

  // Additive averages and minima measure whole attributed occurrences, not their temporal shares.
  const wholeRows = new Set<unknown>();
  const numbers = presentIn
    .flatMap((row): unknown[] => {
      if (metric.agg !== 'avg' && metric.agg !== 'min') return [row[metric.field]];
      const whole = row[DRIVER_WHOLE_MEASURES] as Raw | undefined;
      if (!whole || !(metric.field in whole)) return [row[metric.field]];
      const original = row[DRIVER_ORIGINAL];
      if (original === undefined) return [whole[metric.field]];
      if (wholeRows.has(original)) return [];
      wholeRows.add(original);
      return [whole[metric.field]];
    })
    .map(Number)
    .filter((value) => Number.isFinite(value));
  if (metric.agg === 'sum') return sum(numbers);
  if (numbers.length === 0) return undefined;
  if (metric.agg === 'avg') return sum(numbers) / numbers.length;
  if (metric.agg === 'min') return numbers.reduce((low, one) => Math.min(low, one));
  if (metric.agg === 'max') return numbers.reduce((high, one) => Math.max(high, one));
  /// Nearest rank, so p95 of a handful of rows is one of those rows and not an interpolation.
  const sorted = [...numbers].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(0.95 * sorted.length) - 1)];
}

export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

/// A day string, a stamp in milliseconds or a Date — every time a dataset puts in a row.
export function msOf(value: unknown): number | undefined {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? parsed : undefined;
}

/// The ISO week the day belongs to, Monday first, as `2026-W49`.
export function isoWeek(day: string): string {
  const thursday = new Date(Date.parse(`${day}T00:00:00.000Z`));
  thursday.setUTCDate(thursday.getUTCDate() + 4 - (thursday.getUTCDay() || 7));
  const firstDay = Date.UTC(thursday.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((thursday.getTime() - firstDay) / DAY_MS + 1) / 7);
  return `${thursday.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

export function timeKey(ms: number, granularity: Granularity | undefined, zone: string): string {
  const local = localAt(ms, zone);
  switch (granularity) {
    case 'hour':
      return `${local.day} ${String(local.hour).padStart(2, '0')}`;
    case 'week':
      return isoWeek(local.day);
    case 'month':
      return local.day.slice(0, 7);
    case 'weekday':
      return WEEKDAYS[local.weekday]!;
    default:
      return local.day;
  }
}

/// A day a dataset already put in the install's zone is a calendar date, not an instant, so it is
/// bucketed by its own digits: read as UTC midnight and shown in a zone west of UTC it would be
/// the day before. A day has no hour, so an hour bucket of one is its first.
function dayKeyOf(day: string, granularity: Granularity | undefined): string {
  switch (granularity) {
    case 'hour':
      return `${day} 00`;
    case 'week':
      return isoWeek(day);
    case 'month':
      return day.slice(0, 7);
    case 'weekday':
      return WEEKDAYS[new Date(`${day}T00:00:00.000Z`).getUTCDay()]!;
    default:
      return day;
  }
}

/// What the row is filed under at one level: the bucket of a time field, the value of anything else.
export function bucketOf(raw: Raw, level: Level, zone: string): string {
  const value = raw[level.field];
  if (value === undefined || value === null) return '';
  if (!level.time) return String(value);
  if (typeof value === 'string' && dayOf(value)) return dayKeyOf(value, level.granularity);
  const ms = msOf(value);
  return ms === undefined ? String(value) : timeKey(ms, level.granularity, zone);
}

export function put(row: Row, key: string, value: string | number | undefined): void {
  if (value !== undefined) row[key] = value;
}

export function compare(left: Row, right: Row, sort: Sort[]): number {
  for (const one of sort) {
    const sign = one.dir === 'desc' ? -1 : 1;
    const a = left[one.by];
    const b = right[one.by];
    if (typeof a === 'number' && typeof b === 'number') {
      if (a !== b) return (a - b) * sign;
      continue;
    }
    const cmp = String(a ?? '').localeCompare(String(b ?? ''));
    if (cmp !== 0) return cmp * sign;
  }
  return 0;
}

/// The units a filter names, which are both a row filter and the list a dense report fills in.
/**
 * Which units the question is about, read off the filter so the sources only ever load those. Only
 * a leaf that has to hold narrows anything: a unit named inside an `any` is one of several answers,
 * so a tree like that scopes to the whole fleet and the filter does the rest. Undefined is every
 * unit; an empty list is none, which is what `unitId in []` (a scope of an empty group) asks.
 *
 * Several such leaves all hold at once, so only a unit every one of them names is loaded: a report's
 * own units are narrowed by the scope it is run with, and a source may tell what it loaded, as the
 * address of a place does.
 */
export function idsIn(filter: Filter[] | undefined): string[] | undefined {
  let ids: string[] | undefined;
  const narrow = (named: unknown[]) => {
    const units = new Set(named.filter((one) => typeof one === 'string'));
    ids = ids ? ids.filter((id) => units.has(id)) : [...units];
  };
  const narrowing = (nodes: Filter[]): Condition[] =>
    nodes.flatMap((node) => ('all' in node ? narrowing(node.all) : 'any' in node ? [] : [node]));
  for (const one of narrowing(filter ?? [])) {
    if (one.field !== 'unitId') continue;
    if (one.op === '=' && typeof one.value === 'string') narrow([one.value]);
    if (one.op === 'in' && Array.isArray(one.value)) narrow(one.value);
  }
  return ids;
}

/// Every field a question reads: shown, sorted on, grouped by, measured or filtered on. A column or
/// an order may name a metric's alias, which reads the metric's field, whatever it is called.
export function fieldsRead(spec: ReportSpec): Set<string> {
  const tested = (nodes: Filter[] = []): string[] =>
    nodes.flatMap((node) =>
      'all' in node ? tested(node.all) : 'any' in node ? tested(node.any) : [node.field],
    );
  const aliases = new Set((spec.metrics ?? []).map(aliasOf));
  const shown = [...(spec.columns ?? []), ...(spec.sort ?? []).map((one) => one.by)];
  return new Set([
    ...shown.filter((key) => !aliases.has(key)),
    ...(spec.groupBy ?? []).map((level) => (typeof level === 'string' ? level : level.field)),
    ...(spec.metrics ?? []).flatMap((metric) => [metric.field, ...tested(metric.where)]),
    ...tested(spec.filter),
  ]);
}

export const asObject = (value: unknown): Record<string, unknown> =>
  (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;

export const COMPARISONS = new Set<string>(['>', '>=', '<', '<=']);
/// The shapes a number is kept in. A stamp is milliseconds, so `min` and `max` over one are the
/// first and the last move — which is what the three screens have always called them.
export const NUMBERS = new Set<string>(['int', 'num1', 'min', 'stamp']);
/// The aggregations that are not arithmetic, so they read any field whatever shape it is kept in.
export const PLAIN = new Set<Agg>(['count', 'countDistinct', 'first', 'last']);
export const numeric = (value: unknown) =>
  (typeof value === 'number' || (typeof value === 'string' && value.trim() !== '')) &&
  Number.isFinite(Number(value));
