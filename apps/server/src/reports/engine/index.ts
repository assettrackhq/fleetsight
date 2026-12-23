// The report compiler, with no storage in it: a spec is checked against the catalog it was built
// with, its rows come from whatever sources the install plugs in, and the maths runs here.

import { dayOf, daySpan } from '@routly/contract';
import { z } from 'zod';
import { type Catalog, catalogSchema } from '../catalog.js';
import type { Answer, ReportSpec, Row, Source } from '../spec.js';
import { shapesOf } from './catalog.js';
import { compare, fieldsRead, idsIn, matches } from './pure.js';
import { rowsFrom } from './rows.js';
import { specFrom } from './spec.js';
import {
  attrsOf,
  type Memo,
  newMemo,
  type Raw,
  type ReportsOptions,
  type Scope,
  type Unit,
} from './types.js';

export type {
  Loader,
  Memo,
  Raw,
  ReportsOptions,
  Scope,
  Unit,
  UnitDirectory,
} from './types.js';
export { attrsOf, newMemo, unitRows } from './types.js';

/// A catalog that does not parse, or a source with nothing to load it, is refused when the engine is
/// built: the install does not start, rather than answering a report with an empty table.
export function createReports<C = undefined, S extends string = string>(
  options: ReportsOptions<C, S>,
) {
  const { loaders, onDemand, units, groupLevels, mostBuckets, mostDays } = options;
  const checked = catalogSchema.safeParse(options.catalog);
  if (!checked.success) throw new Error(`report catalog: ${z.prettifyError(checked.error)}`);
  const shapes = shapesOf(options.catalog as Catalog, groupLevels, mostBuckets, mostDays);
  const { SOURCES, FIELDS, DIMENSIONS, fieldsOf, fieldOf, columnOf, creditsOf } = shapes;
  const unloaded = SOURCES.filter((source) => typeof loaders[source as S] !== 'function');
  if (unloaded.length > 0) throw new Error(`report catalog: no loader for ${unloaded.join(', ')}`);

  function unitsFor(ids: string[], ctx: C, memo?: Memo): Promise<Unit[]> {
    const key = ids.join(',');
    const hit = memo?.units.get(key);
    if (hit !== undefined) return hit;
    const found = units.list(ids, ctx);
    memo?.units.set(key, found);
    return found;
  }

  /// A source's rows with their unit's attribute fields filled in, so no source has to know what a
  /// unit is called or whether its card is failing.
  async function rowsOf(source: Source, scope: Scope, ctx: C): Promise<Raw[]> {
    const load = loaders[source as S];
    if (!load) return [];
    /// A dimension the unit holds rather than the row (the groups it is in) is filled the same way;
    /// a row's own value for a key always wins over the unit's.
    const keys = fieldsOf(source)
      .filter((field) => field.kind !== 'measure')
      .map((field) => field.key);
    const byId = new Map(scope.units.map((unit) => [unit.id, attrsOf(unit)]));
    const rows = await load(scope, ctx);
    return rows.map((row) => {
      const attrs = byId.get(String(row.unitId));
      if (!attrs) return row;
      const filled: Raw = {};
      for (const key of keys) if (attrs[key] !== undefined) filled[key] = attrs[key];
      return { ...filled, ...row };
    });
  }

  function dataFor(source: Source, scope: Scope, ctx: C, memo?: Memo): Promise<Raw[]> {
    const key = `${source}|${scope.onDemand}|${scope.zone}|${scope.start}|${scope.end}|${scope.ids.join(',')}`;
    const hit = memo?.data.get(key);
    if (hit !== undefined) return hit;
    const made = rowsOf(source, scope, ctx);
    memo?.data.set(key, made);
    return made;
  }

  const { levelsOf, plain, grouped, totalsOf } = rowsFrom(shapes);

  /**
   * The rows the line under the table adds up. A row whose level holds a list (a unit in two groups)
   * is in the table once per value, so group totals may overlap; the line under it is worked out
   * with that level left out, which counts every row, and so every unit, once.
   */
  function totalled(spec: ReportSpec, scope: Scope, kept: Raw[], rows: Row[]): Row[] {
    if (!spec.totals) return rows;
    const levels = levelsOf(spec.groupBy, spec.source);
    const listed = levels.map((level) => kept.some((raw) => Array.isArray(raw[level.field])));
    if (!listed.includes(true)) return rows;
    const groupBy = (spec.groupBy ?? []).filter((_, index) => !listed[index]);
    return grouped({ ...spec, groupBy }, scope, kept, true);
  }
  const { parseSpec } = specFrom(shapes);

  /**
   * One spec, run. `inZone` is where the days of a window that names no zone of its own begin.
   *
   * note: the window is pushed into the sources and the aggregation then runs here rather than as a
   * generated `group by`. Dense days, a share of a sum and a filtered measure are not one SQL
   * statement over today's maths, and a fleet's week is thousands of rows, not millions. The upgrade
   * path is per source: a source learns to answer grouped, and this pipeline stays as it is.
   */
  async function runSpecCounted(
    spec: ReportSpec,
    inZone: string,
    memo?: Memo,
    ctx?: C,
  ): Promise<{ answer: Answer; total: number }> {
    const metrics = spec.metrics ?? [];
    const levels = levelsOf(spec.groupBy, spec.source);
    const columns = (spec.columns ?? []).map((key) => {
      const column = columnOf(spec.source, metrics, key);
      if (column.shape === 'stamp' && levels.some((level) => level.time && level.field === key))
        return { ...column, timeBucket: true as const };
      return column;
    });
    const ranAt = new Date().toISOString();
    const read = fieldsRead(spec);
    const credits = creditsOf(spec.source, read);

    const from = dayOf(spec.window.from);
    const to = dayOf(spec.window.to);
    const ids = idsIn(spec.filter);
    const found = ids?.length === 0 ? [] : await unitsFor(ids ?? [], ctx as C, memo);
    if (!from || !to || found.length === 0)
      return { answer: { columns, rows: [], totals: null, ranAt, credits }, total: 0 };

    const zone = spec.window.tz ?? inZone;
    const scope: Scope = {
      onDemand: (onDemand?.[spec.source as S] ?? []).filter((field) => read.has(field)),
      units: found,
      ids: found.map((unit) => unit.id),
      start: daySpan(from.day, zone).start,
      end: daySpan(to.day, zone).end,
      zone,
    };
    const data = await dataFor(spec.source, scope, ctx as C, memo);
    const kept = data.filter((row) => matches(row, spec.filter));

    /// The metrics decide this as much as the grouping does: a spec that asks for sums and names no
    /// dimension means the whole window in one row, and answering it with the raw rows instead
    /// hands back a table whose every measure column is empty.
    const aggregated = (spec.groupBy ?? []).length > 0 || metrics.length > 0;
    const build = (unshaped: boolean) =>
      aggregated
        ? grouped(spec, scope, kept, unshaped)
        : kept.map((raw) => plain(spec.source, raw, unshaped));
    const rows = build(false);
    const summable = spec.totals ? build(true) : [];

    if (spec.sort && spec.sort.length > 0) {
      const sort = spec.sort;
      rows.sort((left, right) => compare(left, right, sort));
    }
    const limited = spec.limit !== undefined ? rows.slice(0, spec.limit) : rows;
    return {
      answer: {
        columns,
        rows: limited,
        totals: totalsOf(spec, totalled(spec, scope, kept, summable)),
        ranAt,
        credits,
      },
      /// The count before the limit cut it: what matched, not what fits in the answer.
      total: rows.length,
    };
  }

  async function runSpec(spec: ReportSpec, inZone: string, memo?: Memo, ctx?: C): Promise<Answer> {
    return (await runSpecCounted(spec, inZone, memo, ctx)).answer;
  }

  return {
    SOURCES,
    FIELDS,
    DIMENSIONS,
    fieldOf,
    columnOf,
    parseSpec,
    runSpec,
    runSpecCounted,
    newMemo,
  };
}

export type Reports<C = undefined> = ReturnType<typeof createReports<C, string>>;
