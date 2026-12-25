import { inputsOf } from '../catalog.js';
import { bad, type Path, type SpecBad } from '../refusal.js';
import {
  AGGS,
  aliasOf,
  DRIVER_SELECTION,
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
import { totalsIn } from './totals.js';
import { tooManyBuckets, windowIn } from './window.js';

/// The aggregations whose answers add up across rows: a sum of sums, a count of counts.
const ADDING = new Set(['sum', 'count', 'countDistinct']);

type Bad = SpecBad;
const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((key): key is string => typeof key === 'string') : [];

export function specFrom(shapes: Shapes): {
  parseSpec: (value: unknown) => { spec: ReportSpec } | Bad;
} {
  const { SOURCES, DIMENSIONS, derived, dimField, fieldOf, fieldsOf, groupLevels } = shapes;

  /**
   * A filter as it arrived: a list of nodes, each a condition or an `all`/`any` branch of its own.
   * The list itself is `and`, so a flat list of conditions — every report ever stored — parses
   * unchanged, and a branch is checked leaf by leaf with the same rules.
   */
  function filtersIn(value: unknown, source: Source, base: Path = ['filter']): Filter[] | Bad {
    if (value === undefined) return [];
    if (!Array.isArray(value))
      return bad('filter must be a list of conditions', base, 'a list of conditions');
    const conditions: Filter[] = [];
    for (const [index, raw] of value.entries()) {
      const one = asObject(raw);
      const here = [...base, index];
      const nodes =
        one.all !== undefined || one.any !== undefined
          ? branchesIn(one, source, here)
          : [conditionIn(one, source, here)];
      for (const node of nodes) {
        if ('error' in node) return node;
        conditions.push(node);
      }
    }
    return conditions;
  }

  function branchesIn(one: Record<string, unknown>, source: Source, base: Path): (Filter | Bad)[] {
    if (one.field !== undefined)
      return [
        bad('a condition cannot also hold a filter branch', base, 'a condition or one branch kind'),
      ];
    if (one.all !== undefined && one.any !== undefined)
      return [bad('a filter node takes either all or any, not both', base, 'one branch kind')];
    const nodes: (Filter | Bad)[] = [];
    for (const branch of ['all', 'any'] as const) {
      if (one[branch] === undefined) continue;
      const at = [...base, branch];
      if (!Array.isArray(one[branch]))
        return [bad(`${branch} must be a list of conditions`, at, 'a list of conditions')];
      const inside = filtersIn(one[branch], source, at);
      if ('error' in inside) return [inside];
      if (inside.length === 0)
        return [bad(`${branch} needs at least one condition`, at, 'at least one condition')];
      nodes.push(branch === 'all' ? { all: inside } : { any: inside });
    }
    return nodes;
  }

  function conditionIn(one: Record<string, unknown>, source: Source, base: Path): Filter | Bad {
    const field = typeof one.field === 'string' ? one.field : '';
    if (!fieldOf(source, field))
      return bad(
        `no such field: ${field}`,
        [...base, 'field'],
        `a field of the \`${source}\` source`,
      );
    const op = OPS.find((known) => known === one.op);
    if (!op) return bad(`an op: ${OPS.join(', ')}`, [...base, 'op'], `one of ${OPS.join(', ')}`);
    /// The value has to be the shape its op reads, or the condition matches nothing and the report
    /// comes back empty as though the fleet had done nothing: `in` compares against a list, and the
    /// four comparisons are arithmetic on both sides.
    if (op === 'in' && !Array.isArray(one.value))
      return bad(`${field} in: a list of values`, [...base, 'value'], 'a list of values');
    if (op !== 'in' && Array.isArray(one.value))
      return bad(`${field} ${op}: one value, not a list`, [...base, 'value'], 'one value');
    if (COMPARISONS.has(op) && !numeric(one.value))
      return bad(`${field} ${op}: a number`, [...base, 'value'], 'a number');
    return { field, op, value: one.value };
  }

  function metricIn(raw: unknown, source: Source, base: Path): Metric | Bad {
    const one = asObject(raw);
    const field = typeof one.field === 'string' ? one.field : '';
    const found = fieldOf(source, field);
    if (!found)
      return bad(
        `no such field: ${field}`,
        [...base, 'field'],
        `a field of the \`${source}\` source`,
      );
    const agg = AGGS.find((known) => known === one.agg);
    if (!agg)
      return bad(`an agg: ${AGGS.join(', ')}`, [...base, 'agg'], `one of ${AGGS.join(', ')}`);
    /// Counting works on anything, and so does taking a value out of the group — the first alarm of
    /// the day is a word. The rest is arithmetic: a `sum` of a plate answers 0, which reads like an
    /// answer and is not one, so an added-up field has to hold a number.
    if (!PLAIN.has(agg) && !NUMBERS.has(found.shape))
      return bad(
        `${agg} needs a number; ${field} is text`,
        [...base, 'field'],
        `a number field for ${agg}`,
      );
    const where = filtersIn(one.where, source, [...base, 'where']);
    if ('error' in where) return where;
    return {
      field,
      agg,
      ...(typeof one.as === 'string' ? { as: one.as } : {}),
      ...(typeof one.label === 'string' ? { label: one.label } : {}),
      ...(one.align === 'right' ? { align: 'right' as const } : {}),
      ...(where.length > 0 ? { where } : {}),
    };
  }

  function metricsIn(value: unknown, source: Source, base: Path = ['metrics']): Metric[] | Bad {
    if (value === undefined) return [];
    if (!Array.isArray(value)) return bad('metrics must be a list', base, 'a list of metrics');
    const metrics: Metric[] = [];
    for (const [index, raw] of value.entries()) {
      const metric = metricIn(raw, source, [...base, index]);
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

  function groupingsIn(value: unknown, source: Source, base: Path = ['groupBy']): Grouping[] | Bad {
    if (value === undefined) return [];
    if (!Array.isArray(value)) return bad('groupBy must be a list', base, 'a list of groups');
    /// Two is what a table can be read as — rows inside rows — and the third level is a report of
    /// its own rather than a column nobody can scan.
    if (value.length > groupLevels)
      return bad(`groupBy: at most ${groupLevels} levels`, base, `at most ${groupLevels} groups`);
    const groupBy: Grouping[] = [];
    for (const [index, raw] of value.entries()) {
      /// The three names the templates have always used, which stay shorthand for their fields.
      const level =
        typeof raw === 'string' || raw === undefined || raw === null
          ? dimensionIn(raw, source, [...base, index])
          : levelIn(asObject(raw), source, [...base, index]);
      if (typeof level !== 'string' && 'error' in level) return level;
      groupBy.push(level);
    }
    return groupBy;
  }

  function dimensionIn(raw: unknown, source: Source, base: Path): Grouping | Bad {
    const dim = DIMENSIONS.find((one) => one === raw);
    if (!dim)
      return bad(`groupBy: ${DIMENSIONS.join(', ')}`, base, `one of ${DIMENSIONS.join(', ')}`);
    /// A dimension this source has no field for puts every row in one blank group, so it is refused
    /// by name: `trips` has a kind and not a type, and a unit has no day.
    if (fieldOf(source, dimField(dim))) return dim;
    const can = DIMENSIONS.filter((one) => fieldOf(source, dimField(one)));
    return bad(`groupBy: ${source} groups by ${can.join(', ')}`, base, `one of ${can.join(', ')}`);
  }

  function levelIn(level: Record<string, unknown>, source: Source, base: Path): Grouping | Bad {
    const field = typeof level.field === 'string' ? level.field : '';
    const found = fieldOf(source, field);
    if (!found)
      return bad(
        `no such field: ${field}`,
        [...base, 'field'],
        `a field of the \`${source}\` source`,
      );
    /// A group is a value a row can be named by. Adding up a measure makes a number, and a number
    /// computed per row is not a name — except a time, which is a name once it is a bucket.
    const time = field === 'day' || found.shape === 'stamp';
    if (found.kind === 'measure' && !time)
      return bad(`groupBy: ${field} is a measure`, [...base, 'field'], 'a dimension or time field');
    if (level.granularity === undefined) return { field };
    const granularity = GRANULARITIES.find((one) => one === level.granularity);
    if (!granularity)
      return bad(
        `granularity: ${GRANULARITIES.join(', ')}`,
        [...base, 'granularity'],
        `one of ${GRANULARITIES.join(', ')}`,
      );
    if (!time)
      return bad(`granularity: ${field} is not a time`, [...base, 'granularity'], 'a time field');
    return { field, granularity };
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

  function sortIn(value: unknown, carried: Set<string>, base: Path = ['sort']): Sort[] | Bad {
    if (value === undefined) return [];
    if (!Array.isArray(value)) return bad('sort must be a list', base, 'a list of sort keys');
    const sort: Sort[] = [];
    for (const [index, raw] of value.entries()) {
      const one = asObject(raw);
      const by = typeof one.by === 'string' ? one.by : '';
      if (!carried.has(by))
        return bad(`no such column: ${by}`, [...base, index, 'by'], 'a column this answer carries');
      sort.push({ by, ...(one.dir === 'desc' ? { dir: 'desc' as const } : {}) });
    }
    return sort;
  }

  /**
   * A spec as it arrived, or the one thing wrong with it. Every field, op, aggregation and column is
   * checked against the catalog, so a model that guesses a column name is told, not quietly given a
   * table with an empty column in it.
   */
  function parseSpec(value: unknown): { spec: ReportSpec } | Bad {
    const body = asObject(value);
    const source = SOURCES.find((one) => one === body.source);
    if (!source)
      return bad(`a source: ${SOURCES.join(', ')}`, ['source'], `one of ${SOURCES.join(', ')}`);
    const window = windowIn(body.window);
    if ('error' in window) return window;
    const filter = filtersIn(body.filter, source);
    if ('error' in filter) return filter;
    const groupBy = groupingsIn(body.groupBy, source);
    if ('error' in groupBy) return groupBy;
    const crowded = tooManyBuckets(shapes, window.from, window.to, groupBy, source);
    if (crowded) return crowded;
    const metrics = metricsIn(body.metrics, source);
    if ('error' in metrics) return metrics;

    const { carried, shown } = carriedOf(source, groupBy, metrics);
    /// The compiler still reads the filtered string list, but a refusal names the index the caller
    /// sent, not the index after non-string entries were dropped.
    const rawColumns = Array.isArray(body.columns) ? body.columns : [];
    const asked = strings(body.columns);
    const unknown = rawColumns.findIndex(
      (key): key is string => typeof key === 'string' && !carried.has(key),
    );
    if (unknown !== -1)
      return bad(
        `no such column: ${rawColumns[unknown]}`,
        ['columns', unknown],
        'a column this answer carries',
      );
    const columns = asked.length > 0 ? asked : shown;

    const sort = sortIn(body.sort, carried);
    if ('error' in sort) return sort;
    const limit = body.limit;
    if (limit !== undefined && (typeof limit !== 'number' || !Number.isFinite(limit) || limit < 1))
      return bad(
        'limit must be a count',
        ['limit'],
        'a number of at least 1; fractions round down',
      );
    const line = totalsIn(body.totals, source, columns, metrics, totalsLine);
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
        ...(strings(body.driverIds).length > 0 ? { driverIds: strings(body.driverIds) } : {}),
        ...(strings(body.driverGroupIds).length > 0
          ? { driverGroupIds: strings(body.driverGroupIds) }
          : {}),
        ...(line.totals ? { totals: line.totals } : {}),
        ...((value as { [DRIVER_SELECTION]?: ReportSpec[typeof DRIVER_SELECTION] })[
          DRIVER_SELECTION
        ]
          ? {
              [DRIVER_SELECTION]: (
                value as { [DRIVER_SELECTION]?: ReportSpec[typeof DRIVER_SELECTION] }
              )[DRIVER_SELECTION],
            }
          : {}),
      },
    };
  }

  return { parseSpec };
}
