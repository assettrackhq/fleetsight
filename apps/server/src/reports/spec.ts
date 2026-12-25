export const DRIVER_SELECTION = Symbol('current temporal driver selection');
export type DriverSelection = Map<string, Set<string>>;

// One report spec — source, window, filter, grouping, metrics, columns — and the shape of a field.
// Which sources and fields exist is the install's catalog, handed to the engine, not written here.
import { type DataCredit, MINUTE_MS } from '@routly/contract';

/// A source's name, as the catalog the engine was built with spells it.
export type Source = string;

/**
 * The plan's five aggregations, two the three screens already needed — `min` is what "first move"
 * is, `countDistinct` what "days used" is — and two a widget needs to show a value rather than a
 * number. None of them needed a new concept.
 */
export type Agg =
  | 'sum'
  | 'avg'
  | 'min'
  | 'max'
  | 'count'
  | 'countDistinct'
  | 'p95'
  | 'first'
  | 'last';
export const AGGS: readonly Agg[] = [
  'sum',
  'avg',
  'min',
  'max',
  'count',
  'countDistinct',
  'p95',
  /// Not a number but a value: the first status a card was in, the last place a van was seen. Both
  /// read the group in the order the dataset handed it over, which is the order the rows are in.
  'first',
  'last',
];

export type Op = '=' | '!=' | '>' | '>=' | '<' | '<=' | 'in' | 'contains';
export const OPS: readonly Op[] = ['=', '!=', '>', '>=', '<', '<=', 'in', 'contains'];

/// A shorthand a grouping may use for a field, like `'unit'` for `{ field: 'unitId' }`.
export type Dimension = string;

/// How a time field becomes one bucket. `weekday` is the odd one: it folds a month of Mondays into
/// one row, which is the only way "which day of the week do we break things on" is a question.
export type Granularity = 'hour' | 'day' | 'week' | 'month' | 'weekday';
export const GRANULARITIES: readonly Granularity[] = ['hour', 'day', 'week', 'month', 'weekday'];

/**
 * One level of grouping: any dimension the source can answer with, and for a time field how coarse
 * the bucket is. The three short names stay valid — `'unit'` is `{ field: 'unitId' }` — so a saved
 * question and an agent that learned the old shape keep working.
 */
export type GroupLevel = { field: string; granularity?: Granularity };
export type Grouping = Dimension | GroupLevel;

/// How a raw value becomes the cell a person reads. The raw value stays raw until the very end, so
/// a sum of minutes rounds once at the bottom instead of once per row on the way there.
export type Shape = 'text' | 'int' | 'num1' | 'min' | 'stamp';

/// What a number is counted in, where `Shape` alone cannot say: a catalog field of shape `int` may
/// be kilometres an hour or bytes. A column carries the unit in place of the shape it refines.
export type Unit = 'km' | 'kmh' | 'celsius' | 'hours' | 'sec' | 'bytes';

export type Column = {
  key: string;
  label: string;
  align?: 'right';
  shape?: Shape | Unit;
  timeBucket?: true;
};
export type Row = Record<string, string | number>;

/// A report, answered: the columns it has, the rows under them and the line at the bottom. Named
/// here rather than in the renderer, because it is what a report *is* and not how it is written out.
export interface Answer {
  columns: Column[];
  rows: Row[];
  totals: Row | null;
  ranAt: string;
  /// Whose data, other than the fleet's own, the question read; the licence asks for it by name.
  credits: DataCredit[];
}

export type Condition = { field: string; op: Op; value: unknown };

/**
 * A filter is a tree: a plain condition, or every branch of `all`, or any branch of `any`. The top
 * of the tree is a list, which is `and`, so the flat `Condition[]` every report was written with is
 * the same tree with one level.
 */
export type Filter = Condition | { all: Filter[] } | { any: Filter[] };

export type Metric = {
  field: string;
  agg: Agg;
  /// The output key. Defaults to the field's, which is what a plain `sum` of `clips` wants.
  as?: string;
  label?: string;
  align?: 'right';
  shape?: Shape;
  /// A measure of its own slice: driving minutes are the trip rows, idling the idle rows.
  where?: Filter[];
};

/// A count is a count whatever it counted, so it never inherits the shape of the column it read.
export const COUNTING: readonly Agg[] = ['count', 'countDistinct'];

export const aliasOf = (metric: Metric) => metric.as ?? metric.field;

export type Sort = { by: string; dir?: 'asc' | 'desc' };

export interface ReportSpec {
  source: Source;
  window: { from: string; to: string; tz?: string };
  filter?: Filter[];
  groupBy?: Grouping[];
  metrics?: Metric[];
  columns?: string[];
  sort?: Sort[];
  limit?: number;
  /**
   * Every unit in scope gets a row, and every day in the window, even one with nothing in it: "which
   * units sat still last week" is answered by the empty rows, so a group with no rows is still a row.
   */
  dense?: boolean;
  totals?: { on: string; label: string; of: string[] };
  driverIds?: string[];
  driverGroupIds?: string[];
  /** Run-time evidence only; never serialized into a stored report. */
  [DRIVER_SELECTION]?: DriverSelection;
}

export const stamp = (when: Date) => when.toISOString().slice(0, 16).replace('T', ' ');
export const round1 = (value: number) => Math.round(value * 10) / 10;
export const share = (part: number, whole: number) =>
  `${whole === 0 ? 0 : Math.round((part / whole) * 100)}%`;

/// The raw value as a cell. `undefined` means the row has nothing to say, and the key is left out
/// rather than written as an empty string: the console tells the two apart.
export function shaped(value: unknown, shape: Shape): string | number | undefined {
  if (value === undefined || value === null) return undefined;
  /// A unit's groups, shown on a row that is not grouped by them.
  if (Array.isArray(value)) return value.length > 0 ? value.join(', ') : undefined;
  switch (shape) {
    case 'text':
      return typeof value === 'number' ? value : String(value);
    case 'int':
      return Math.round(Number(value));
    case 'num1':
      return round1(Number(value));
    case 'min':
      return Math.round(Number(value) / MINUTE_MS);
    case 'stamp':
      return stamp(new Date(Number(value)));
  }
}
