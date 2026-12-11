import { inputsOf } from '../catalog.js';
import { DAY_MS, dayOf, isZone } from '../day.js';
import {
  AGGS,
  aliasOf,
  type Filter,
  GRANULARITIES,
  type Grouping,
  type Metric,
  OPS,
  type ReportSpec,
  type Source,
} from '../spec.js';
import type { Shapes } from './catalog.js';
import { asObject, COMPARISONS, NUMBERS, numeric, PLAIN, type Sort } from './pure.js';

/// The aggregations whose answers add up across rows: a sum of sums, a count of counts.
const ADDING = new Set(['sum', 'count', 'countDistinct']);

type Bad = { error: string };
type Day = NonNullable<ReturnType<typeof dayOf>>;

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((key): key is string => typeof key === 'string') : [];

/// How many buckets a day of window makes at each grain, for counting them before anything runs.
/// `weekday` folds every day into seven, so a window's length does not grow it.
const BUCKETS_A_DAY: Partial<Record<string, number>> = {
  hour: 24,
  day: 1,
  week: 1 / 7,
  month: 1 / 30,
  weekday: 0,
};

export function specFrom(shapes: Shapes): {
  parseSpec: (value: unknown) => { spec: ReportSpec } | Bad;
} {
  const { SOURCES, DIMENSIONS, derived, dimField, fieldOf, fieldsOf, groupLevels, mostBuckets } =
    shapes;

  /**
   * A filter as it arrived: a list of nodes, each a condition or an `all`/`any` branch of its own.
   * The list itself is `and`, so a flat list of conditions — every report ever stored — parses
   * unchanged, and a branch is checked leaf by leaf with the same rules.
   */
  function filtersIn(value: unknown, source: Source): Filter[] | Bad {
    if (value === undefined) return [];
    if (!Array.isArray(value)) return { error: 'filter must be a list of conditions' };
    const conditions: Filter[] = [];
    for (const raw of value) {
      const one = asObject(raw);
      const nodes =
        one.all !== undefined || one.any !== undefined
          ? branchesIn(one, source)
          : [conditionIn(one, source)];
      for (const node of nodes) {
        if ('error' in node) return node;
        conditions.push(node);
      }
    }
    return conditions;
  }

  function branchesIn(one: Record<string, unknown>, source: Source): (Filter | Bad)[] {
    const nodes: (Filter | Bad)[] = [];
    for (const branch of ['all', 'any'] as const) {
      if (one[branch] === undefined) continue;
      if (!Array.isArray(one[branch])) return [{ error: `${branch} must be a list of conditions` }];
      const inside = filtersIn(one[branch], source);
      if ('error' in inside) return [inside];
      if (inside.length === 0) return [{ error: `${branch} needs at least one condition` }];
      nodes.push(branch === 'all' ? { all: inside } : { any: inside });
    }
    return nodes;
  }

  function conditionIn(one: Record<string, unknown>, source: Source): Filter | Bad {
    const field = typeof one.field === 'string' ? one.field : '';
    if (!fieldOf(source, field)) return { error: `no such field: ${field}` };
    const op = OPS.find((known) => known === one.op);
    if (!op) return { error: `an op: ${OPS.join(', ')}` };
    /// The value has to be the shape its op reads, or the condition matches nothing and the report
    /// comes back empty as though the fleet had done nothing: `in` compares against a list, and the
    /// four comparisons are arithmetic on both sides.
    if (op === 'in' && !Array.isArray(one.value)) return { error: `${field} in: a list of values` };
    if (op !== 'in' && Array.isArray(one.value)) {
      return { error: `${field} ${op}: one value, not a list` };
    }
    if (COMPARISONS.has(op) && !numeric(one.value)) return { error: `${field} ${op}: a number` };
    return { field, op, value: one.value };
  }

  function metricIn(raw: unknown, source: Source): Metric | Bad {
    const one = asObject(raw);
    const field = typeof one.field === 'string' ? one.field : '';
    const found = fieldOf(source, field);
    if (!found) return { error: `no such field: ${field}` };
    const agg = AGGS.find((known) => known === one.agg);
    if (!agg) return { error: `an agg: ${AGGS.join(', ')}` };
    /// Counting works on anything, and so does taking a value out of the group — the first alarm of
    /// the day is a word. The rest is arithmetic: a `sum` of a plate answers 0, which reads like an
    /// answer and is not one, so an added-up field has to hold a number.
    if (!PLAIN.has(agg) && !NUMBERS.has(found.shape)) {
      return { error: `${agg} needs a number; ${field} is text` };
    }
    const where = filtersIn(one.where, source);
    if ('error' in where) return where;
    return {
      field,
      agg,
      ...(typeof one.as === 'string' ? { as: one.as } : {}),
      ...(typeof one.label === 'string' ? { label: one.label } : {}),
      ...(where.length > 0 ? { where } : {}),
    };
  }

  function metricsIn(value: unknown, source: Source): Metric[] | Bad {
    if (value === undefined) return [];
    if (!Array.isArray(value)) return { error: 'metrics must be a list' };
    const metrics: Metric[] = [];
    for (const raw of value) {
      const metric = metricIn(raw, source);
      if ('error' in metric) return metric;
      metrics.push(metric);
    }
    return metrics;
  }

  /**
   * `totals: true` as the line it means: every column that adds up — a sum or a count, a measure read
   * straight off the row that is not a time or a top speed, a derived column whose inputs are on the
   * line or that is itself a difference — labelled in the first column that does not. A share comes
   * after its parts, because the line works it out again from them.
   */
  function totalsLine(source: Source, columns: string[], metrics: Metric[]): ReportSpec['totals'] {
    const adds = (key: string, summed: string[]): boolean => {
      const metric = metrics.find((one) => aliasOf(one) === key);
      if (metric) return ADDING.has(metric.agg);
      const def = derived[key];
      if (def) return def.op === 'difference' || inputsOf(def).every((one) => summed.includes(one));
      const field = fieldOf(source, key);
      return field?.kind === 'measure' && field.shape !== 'stamp' && field.additive !== false;
    };
    const plain = columns.filter((key) => !derived[key] && adds(key, []));
    const of = [...plain, ...columns.filter((key) => derived[key] && adds(key, plain))];
    if (of.length === 0) return undefined;
    const on = columns.find((key) => !of.includes(key)) ?? (columns[0] as string);
    return { on, label: 'Total', of };
  }

  function windowIn(value: unknown): { from: Day; to: Day; tz?: string } | Bad {
    const window = asObject(value);
    const from = dayOf(window.from);
    const to = dayOf(window.to);
    if (!from || !to) return { error: 'window.from and window.to must be YYYY-MM-DD' };
    if (to.at + DAY_MS <= from.at) return { error: 'window.to is before window.from' };
    const tz = window.tz;
    if (tz === undefined) return { from, to };
    if (typeof tz !== 'string' || !isZone(tz)) {
      return { error: `window.tz: no such time zone: ${String(tz)}` };
    }
    return { from, to, tz };
  }

  function groupingsIn(value: unknown, source: Source): Grouping[] | Bad {
    if (value === undefined) return [];
    if (!Array.isArray(value)) return { error: 'groupBy must be a list' };
    /// Two is what a table can be read as — rows inside rows — and the third level is a report of
    /// its own rather than a column nobody can scan.
    if (value.length > groupLevels) return { error: `groupBy: at most ${groupLevels} levels` };
    const groupBy: Grouping[] = [];
    for (const raw of value) {
      /// The three names the templates have always used, which stay shorthand for their fields.
      const level =
        typeof raw === 'string' || raw === undefined || raw === null
          ? dimensionIn(raw, source)
          : levelIn(asObject(raw), source);
      if (typeof level !== 'string' && 'error' in level) return level;
      groupBy.push(level);
    }
    return groupBy;
  }

  function dimensionIn(raw: unknown, source: Source): Grouping | Bad {
    const dim = DIMENSIONS.find((one) => one === raw);
    if (!dim) return { error: `groupBy: ${DIMENSIONS.join(', ')}` };
    /// A dimension this source has no field for puts every row in one blank group, so it is refused
    /// by name: `trips` has a kind and not a type, and a unit has no day.
    if (fieldOf(source, dimField(dim))) return dim;
    const can = DIMENSIONS.filter((one) => fieldOf(source, dimField(one)));
    return { error: `groupBy: ${source} groups by ${can.join(', ')}` };
  }

  function levelIn(level: Record<string, unknown>, source: Source): Grouping | Bad {
    const field = typeof level.field === 'string' ? level.field : '';
    const found = fieldOf(source, field);
    if (!found) return { error: `no such field: ${field}` };
    /// A group is a value a row can be named by. Adding up a measure makes a number, and a number
    /// computed per row is not a name — except a time, which is a name once it is a bucket.
    const time = field === 'day' || found.shape === 'stamp';
    if (found.kind === 'measure' && !time) return { error: `groupBy: ${field} is a measure` };
    if (level.granularity === undefined) return { field };
    const granularity = GRANULARITIES.find((one) => one === level.granularity);
    if (!granularity) return { error: `granularity: ${GRANULARITIES.join(', ')}` };
    if (!time) return { error: `granularity: ${field} is not a time` };
    return { field, granularity };
  }

  /// A dense report fills in every bucket its window has, so the window and the grain together say
  /// how much the engine will hold: a thousand years by the hour is nine million labels in one
  /// process. The window stays open and the buckets are the bound.
  function tooManyBuckets(from: Day, to: Day, groupBy: Grouping[]): Bad | undefined {
    const days = Math.ceil((to.at + DAY_MS - from.at) / DAY_MS);
    for (const level of groupBy) {
      if (typeof level === 'string' || !level.granularity) continue;
      const buckets = Math.ceil(days * (BUCKETS_A_DAY[level.granularity] ?? 1));
      if (buckets > mostBuckets) {
        return { error: `window: ${buckets} ${level.granularity} buckets, at most ${mostBuckets}` };
      }
    }
    return undefined;
  }

  /**
   * What a row of this answer will carry, and the columns it shows when none are asked for: the
   * dimensions it is grouped by, the unit's own attributes when every row is one unit, the metrics'
   * aliases, and a derived column whose inputs are among them. A column is held to this and not to
   * the catalog, because a key the catalog knows and the answer never fills is the empty column
   * this refusal exists for.
   */
  function carriedOf(source: Source, groupBy: Grouping[], metrics: Metric[]) {
    const levels = groupBy.map((one) => (typeof one === 'string' ? { field: dimField(one) } : one));
    const byUnit = levels.some((level) => level.field === 'unitId' || level.field === 'unit');
    const named = levels
      .filter((level) => level.field !== 'unitId' && level.field !== 'unit')
      .map((level) => level.field);
    const attrs = fieldsOf(source)
      .filter((field) => field.kind === 'attr')
      .map((field) => field.key);
    const carried = new Set<string>(
      groupBy.length > 0 || metrics.length > 0
        ? [...named, ...(byUnit ? attrs : []), ...metrics.map(aliasOf)]
        : fieldsOf(source).map((field) => field.key),
    );
    for (const [key, one] of Object.entries(derived)) {
      if (inputsOf(one).every((input) => carried.has(input))) carried.add(key);
    }
    const shown = [...named, ...attrs, ...metrics.map(aliasOf)].filter((key) => carried.has(key));
    return { carried, shown };
  }

  function sortIn(value: unknown, carried: Set<string>): Sort[] | Bad {
    if (value === undefined) return [];
    if (!Array.isArray(value)) return { error: 'sort must be a list' };
    const sort: Sort[] = [];
    for (const raw of value) {
      const one = asObject(raw);
      const by = typeof one.by === 'string' ? one.by : '';
      if (!carried.has(by)) return { error: `no such column: ${by}` };
      sort.push({ by, ...(one.dir === 'desc' ? { dir: 'desc' as const } : {}) });
    }
    return sort;
  }

  /// A totals line names the column its label sits in and the columns to add up, so both are held
  /// to the answer's own columns: a total of something the table does not show is a number from
  /// nowhere.
  function totalsIn(
    value: unknown,
    source: Source,
    columns: string[],
    metrics: Metric[],
  ): { totals: ReportSpec['totals'] } | Bad {
    if (value === true) return { totals: totalsLine(source, columns, metrics) };
    if (value === undefined || value === false) return { totals: undefined };
    const line = asObject(value);
    const on = typeof line.on === 'string' ? line.on : '';
    if (!columns.includes(on)) return { error: `totals.on must be a column: ${on || '(none)'}` };
    const of = strings(line.of);
    const stray = of.find((key) => !columns.includes(key));
    if (stray !== undefined) return { error: `totals.of: no such column: ${stray}` };
    return { totals: { on, label: typeof line.label === 'string' ? line.label : 'Total', of } };
  }

  /**
   * A spec as it arrived, or the one thing wrong with it. Every field, op, aggregation and column is
   * checked against the catalog, so a model that guesses a column name is told, not quietly given a
   * table with an empty column in it.
   */
  function parseSpec(value: unknown): { spec: ReportSpec } | Bad {
    const body = asObject(value);
    const source = SOURCES.find((one) => one === body.source);
    if (!source) return { error: `a source: ${SOURCES.join(', ')}` };
    const window = windowIn(body.window);
    if ('error' in window) return window;
    const filter = filtersIn(body.filter, source);
    if ('error' in filter) return filter;
    const groupBy = groupingsIn(body.groupBy, source);
    if ('error' in groupBy) return groupBy;
    const crowded = tooManyBuckets(window.from, window.to, groupBy);
    if (crowded) return crowded;
    const metrics = metricsIn(body.metrics, source);
    if ('error' in metrics) return metrics;

    const { carried, shown } = carriedOf(source, groupBy, metrics);
    const asked = strings(body.columns);
    const unknown = asked.find((key) => !carried.has(key));
    if (unknown !== undefined) return { error: `no such column: ${unknown}` };
    const columns = asked.length > 0 ? asked : shown;

    const sort = sortIn(body.sort, carried);
    if ('error' in sort) return sort;
    const limit = body.limit;
    if (
      limit !== undefined &&
      (typeof limit !== 'number' || !Number.isFinite(limit) || limit < 1)
    ) {
      return { error: 'limit must be a count' };
    }
    const line = totalsIn(body.totals, source, columns, metrics);
    if ('error' in line) return line;
    const { from, to, tz } = window;

    return {
      spec: {
        source,
        window: { from: from.day, to: to.day, ...(tz !== undefined ? { tz } : {}) },
        ...(filter.length > 0 ? { filter } : {}),
        ...(groupBy.length > 0 ? { groupBy } : {}),
        ...(metrics.length > 0 ? { metrics } : {}),
        columns,
        ...(sort.length > 0 ? { sort } : {}),
        ...(limit !== undefined ? { limit: Math.floor(limit as number) } : {}),
        ...(body.dense === true ? { dense: true } : {}),
        ...(line.totals ? { totals: line.totals } : {}),
      },
    };
  }

  return { parseSpec };
}
