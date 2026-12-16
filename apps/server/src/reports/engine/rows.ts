import { HOUR_MS } from '@fleetsight/contract';
import { computeDerived, inputsOf } from '../catalog.js';
import { dayIn, daySpan, shiftDay } from '../day.js';
import {
  aliasOf,
  type Grouping,
  type GroupLevel,
  type ReportSpec,
  type Row,
  type Source,
  shaped,
} from '../spec.js';
import type { Shapes } from './catalog.js';
import { aggregate, bucketOf, leavesIn, matches, put, sum, timeKey } from './pure.js';
import { attrsOf, type Level, type Raw, type Scope, type Unit } from './types.js';

export function rowsFrom(shapes: Shapes): {
  levelsOf: (groupBy: Grouping[] | undefined, source: Source) => Level[];
  plain: (source: Source, raw: Raw, unshaped?: boolean) => Row;
  grouped: (spec: ReportSpec, scope: Scope, rows: Raw[], unshaped?: boolean) => Row[];
  totalsOf: (spec: ReportSpec, rows: Row[]) => Row | null;
} {
  const { derived, fieldOf, fieldsOf, shapeOf, dimField } = shapes;

  function levelsOf(groupBy: Grouping[] | undefined, source: Source): Level[] {
    return (groupBy ?? []).map((one) => {
      const level: GroupLevel = typeof one === 'string' ? { field: dimField(one) } : one;
      const shape = fieldOf(source, level.field)?.shape;
      const unit = level.field === 'unitId' || level.field === 'unit';
      /// A unit level buckets by id whichever name it was asked by: the dense keys are unit ids, and
      /// two units may share a name.
      return {
        ...level,
        ...(unit ? { field: 'unitId' } : {}),
        time: level.field === 'day' || shape === 'stamp',
        unit,
      };
    });
  }

  /// A column worked out from the cells beside it, once every measure in the row is in place.
  function derive(row: Row): void {
    for (const [key, def] of Object.entries(derived)) {
      if (key in row) continue;
      if (!inputsOf(def).every((input) => typeof row[input] === 'number')) continue;
      row[key] = computeDerived(def, row);
    }
  }

  /// The row as the answer carries it: every field the source filled, shaped for reading.
  function plain(source: Source, raw: Raw, unshaped = false): Row {
    const row: Row = {};
    for (const field of fieldsOf(source)) {
      put(
        row,
        field.key,
        unshaped ? (raw[field.key] as never) : shaped(raw[field.key], field.shape),
      );
    }
    derive(row);
    return row;
  }

  /// `unshaped` leaves measures as the aggregation made them, not rounded or converted for reading,
  /// for the totals line to add up and shape once.
  function grouped(spec: ReportSpec, scope: Scope, rows: Raw[], unshaped = false): Row[] {
    const levels = levelsOf(spec.groupBy, spec.source);
    const metrics = spec.metrics ?? [];
    const source = spec.source;
    const keyOfRow = (raw: Raw) =>
      levels.map((level) => bucketOf(raw, level, scope.zone)).join('|');

    /// A row whose level holds a list (the groups its unit is in) is filed under each value, and a
    /// row whose list is empty under none, which is the bucket with no label.
    let fanned = rows;
    for (const level of levels) {
      fanned = fanned.flatMap((raw) => {
        const value = raw[level.field];
        if (!Array.isArray(value)) return [raw];
        if (value.length === 0) return [{ ...raw, [level.field]: undefined }];
        return value.map((one) => ({ ...raw, [level.field]: one }));
      });
    }

    const buckets = new Map<string, Raw[]>();
    const order: string[] = [];
    for (const raw of fanned) {
      const key = keyOfRow(raw);
      const bucket = buckets.get(key);
      if (bucket) bucket.push(raw);
      else {
        buckets.set(key, [raw]);
        order.push(key);
      }
    }

    /**
     * A dense report asks the window and the scope what the rows are, not the data: the day a camera
     * said nothing is a row of zeros, and a unit nobody drove is still in the list. Only time and
     * units can be filled in that way — a type nothing happened under has no name to put in a cell —
     * so a grouping by anything else is answered from its own rows however dense it asked to be.
     */
    const fillable = spec.dense === true && levels.every((level) => level.time || level.unit);
    /// The scope is every unit the ids allow, so a filled-in unit has to pass the filter too: a
    /// report about the cameras with a failing card must not list the ones whose card is fine. Only
    /// a unit's own attributes can be judged here, because a measure is a row filter with no row yet.
    /// A branch of the tree counts only if every leaf in it is such an attribute.
    const attrOnly = (spec.filter ?? []).filter((node) => {
      const leaves = leavesIn(node);
      return (
        leaves.length > 0 && leaves.every((one) => fieldOf(source, one.field)?.kind === 'attr')
      );
    });
    const fits = (unit: Unit) => matches(attrsOf(unit), attrOnly);

    /// Every bucket the window itself has at one time level: stepped by the hour when the level is
    /// hours and by the calendar day otherwise, since a day the clocks change in is not 24 hours,
    /// with the same label counted once — a month of Mondays is one.
    const spanOf = (level: Level): string[] => {
      const starts: number[] = [];
      if (level.granularity === 'hour') {
        for (let at = scope.start; at < scope.end; at += HOUR_MS) starts.push(at);
      } else {
        for (let day = dayIn(scope.start, scope.zone); ; day = shiftDay(day, 1)) {
          const { start } = daySpan(day, scope.zone);
          if (start >= scope.end) break;
          starts.push(start);
        }
      }
      const labels: string[] = [];
      const seen = new Set<string>();
      for (const at of starts) {
        const label = timeKey(at, level.granularity, scope.zone);
        if (seen.has(label)) continue;
        seen.add(label);
        labels.push(label);
      }
      return labels;
    };

    type Key = { key: string; parts: string[]; unit?: Unit };
    const keys: Key[] = [];
    if (levels.length === 0) {
      /// No grouping is one group — the window itself — and a window nothing happened in still has
      /// an answer: a row of zeros, which is not the same thing as no row at all.
      keys.push({ key: '', parts: [] });
    } else if (fillable) {
      /// Time outermost: a day-by-day report reads as days, each with its units under it, whichever
      /// order the levels were named in.
      const outer = levels
        .map((level, index) => ({ level, index }))
        .sort((left, right) => Number(right.level.time) - Number(left.level.time));
      const parts: string[] = levels.map(() => '');
      const units: (Unit | undefined)[] = levels.map(() => undefined);

      const walk = (depth: number): void => {
        const here = outer[depth];
        if (!here) {
          keys.push({
            key: parts.join('|'),
            parts: [...parts],
            unit: units.find((one) => one !== undefined),
          });
          return;
        }
        if (here.level.unit) {
          for (const unit of scope.units.filter(fits)) {
            parts[here.index] = unit.id;
            units[here.index] = unit;
            walk(depth + 1);
          }
          units[here.index] = undefined;
          return;
        }
        for (const label of spanOf(here.level)) {
          parts[here.index] = label;
          walk(depth + 1);
        }
      };
      walk(0);
    } else {
      for (const key of order) {
        const first = buckets.get(key)?.[0] ?? {};
        keys.push({
          key,
          parts: levels.map((level) => bucketOf(first, level, scope.zone)),
          unit: scope.units.find((one) => one.id === first.unitId),
        });
      }
    }

    return keys.map(({ key, parts, unit }) => {
      const bucket = buckets.get(key) ?? [];
      const row: Row = {};
      /// A bucket with no label — a row whose type was null — is left out rather than written as an
      /// empty cell: the console tells the two apart.
      levels.forEach((level, index) => {
        if (level.unit) return;
        const label = parts[index];
        if (label) put(row, level.field, label);
      });
      /// A unit's own facts come from the unit, so an empty group still knows whose it is. A group
      /// that is not one unit has none of them: the commonest alarm in the fleet is not Van A's.
      if (levels.some((level) => level.unit)) {
        const attrs = unit ? attrsOf(unit) : (bucket[0] ?? {});
        for (const field of fieldsOf(source)) {
          if (field.kind !== 'attr') continue;
          put(row, field.key, shaped(attrs[field.key], field.shape));
        }
      }
      for (const metric of metrics) {
        const value = aggregate(bucket, metric);
        put(
          row,
          aliasOf(metric),
          unshaped ? (value as number | undefined) : shaped(value, shapeOf(source, metric)),
        );
      }
      derive(row);
      return row;
    });
  }

  /**
   * The totals under the table, summed from the rows the report answers with (every row, unrounded,
   * not only those the limit keeps) rather than from the raw rows behind them: a share is worked out
   * again from the summed parts, and a measure the table does not carry is not invented at the bottom.
   */
  function totalsOf(spec: ReportSpec, rows: Row[]): Row | null {
    const totals = spec.totals;
    if (!totals || rows.length === 0) return null;
    const row: Row = { [totals.on]: totals.label };
    for (const key of totals.of) {
      const def = derived[key];
      if (def && inputsOf(def).every((input) => typeof row[input] === 'number')) {
        row[key] = computeDerived(def, row);
        continue;
      }
      const added = sum(
        rows.map((one) => (typeof one[key] === 'number' ? (one[key] as number) : 0)),
      );
      const field = fieldOf(spec.source, key);
      const metric = (spec.metrics ?? []).find((one) => aliasOf(one) === key);
      const shape = metric ? shapeOf(spec.source, metric) : field?.shape;
      /// The rows hold the values unrounded, so the sum is shaped once, at the bottom.
      row[key] =
        shape === 'int' || shape === 'num1' || shape === 'min'
          ? (shaped(added, shape) as number)
          : added;
    }
    return row;
  }

  return { levelsOf, plain, grouped, totalsOf };
}
