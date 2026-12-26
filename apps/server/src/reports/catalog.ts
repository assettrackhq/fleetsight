// What an install can be asked about, as data: its sources and their fields, the columns worked
// out from other columns, and the short names a grouping may use. The engine computes; this says.
import { type DataCredit, dataCredit } from '@routly/contract';
import { z } from 'zod';
import {
  aliasOf,
  COUNTING,
  type Column,
  type Metric,
  type Row,
  type Shape,
  share,
  type Unit,
} from './spec.js';

export type Kind = 'dimension' | 'measure' | 'attr';

/**
 * One field a source answers with. A `dimension` names a row and may group it, a `measure` is read
 * per row and added up, and an `attr` belongs to the unit, so the engine fills it from the unit
 * directory rather than asking the source.
 */
export type FieldDef = {
  label: string;
  kind: Kind;
  shape: Shape;
  /// Refines the shape for the column a field becomes; it is not part of the field catalogue.
  unit?: Unit;
  align?: 'right';
  /// A measure whose rows do not add up — a top speed, a severity — kept out of a totals line.
  additive?: false;
  /// One occurrence over a range, attributed whole to the assignment at its start when split.
  whole?: true;
  /// Raw instants to attribute this measure by; records carry a value and an optional distinct key.
  instants?: string;
  /// Whose data it is when it is not the fleet's own. Carried by the answer, not the field catalogue.
  credit?: DataCredit;
};
export type Field = FieldDef & { key: string };

export type SourceDef = {
  /// What one row of the source is, which is the first thing anybody grouping it has to know.
  grain: string;
  fields: Record<string, FieldDef>;
};

/**
 * A column worked out from cells already in the row, once the sums are in: a share of a week has
 * to be the share of the week's sums, not an average of seven shares. The operations are the
 * engine's, so a catalog kept in a database still says what a column is without carrying code.
 */
export type Derived =
  | { label: string; align?: 'right'; op: 'share'; part: string; of: string[] }
  | {
      label: string;
      align?: 'right';
      op: 'difference';
      from: string;
      minus: string;
      unit?: Unit;
    };

export type Catalog<S extends string = string> = {
  sources: Record<S, SourceDef>;
  derived: Record<string, Derived>;
  /// A short name a grouping may use for a field, as `{ unit: 'unitId' }`.
  dimensions: Record<string, string>;
};

const SHAPES = ['text', 'int', 'num1', 'min', 'stamp'] as const satisfies readonly Shape[];
const UNITS = ['km', 'kmh', 'celsius', 'hours', 'sec', 'bytes'] as const satisfies readonly Unit[];
const KINDS = ['dimension', 'measure', 'attr'] as const satisfies readonly Kind[];

const fieldSchema = z.strictObject({
  label: z.string().min(1),
  kind: z.enum(KINDS),
  shape: z.enum(SHAPES),
  unit: z.enum(UNITS).optional(),
  align: z.literal('right').optional(),
  additive: z.literal(false).optional(),
  whole: z.literal(true).optional(),
  instants: z.string().min(1).optional(),
  credit: dataCredit.optional(),
});

const derivedSchema = z.discriminatedUnion('op', [
  z.strictObject({
    label: z.string().min(1),
    align: z.literal('right').optional(),
    op: z.literal('share'),
    part: z.string().min(1),
    of: z.array(z.string().min(1)).min(1),
  }),
  z.strictObject({
    label: z.string().min(1),
    align: z.literal('right').optional(),
    op: z.literal('difference'),
    from: z.string().min(1),
    minus: z.string().min(1),
    unit: z.enum(UNITS).optional(),
  }),
]);

/// A catalog from anywhere — this repository, a platform's settings table — is checked the same way
/// before an engine is built on it, so a broken one stops the start and not somebody's report.
export const catalogSchema = z
  .strictObject({
    sources: z.record(
      z.string().min(1),
      z.strictObject({
        grain: z.string().min(1),
        fields: z.record(z.string().min(1), fieldSchema),
      }),
    ),
    derived: z.record(z.string().min(1), derivedSchema),
    dimensions: z.record(z.string().min(1), z.string().min(1)),
  })
  .superRefine((catalog, ctx) => {
    const sources = Object.values(catalog.sources);
    for (const [name, field] of Object.entries(catalog.dimensions)) {
      if (sources.some((source) => field in source.fields)) continue;
      ctx.addIssue({
        code: 'custom',
        path: ['dimensions', name],
        message: `no source has a field ${field}`,
      });
    }
  });

/// Kept as written, with only the source names narrowed, so a loader for a source the catalog does
/// not have — or a missing one — is a type error where the install wires them together.
export const defineCatalog = <S extends string>(catalog: Catalog<S>): Catalog<S> => catalog;

/// The cells a derived column reads. All of them have to be numbers in the row, or it is left out.
export function inputsOf(def: Derived): string[] {
  return def.op === 'share' ? [...new Set([def.part, ...def.of])] : [def.from, def.minus];
}

const n = (row: Row, key: string) => Number(row[key] ?? 0);

export function computeDerived(def: Derived, row: Row): string | number {
  if (def.op === 'share') {
    const whole = def.of.reduce((total, key) => total + n(row, key), 0);
    return share(n(row, def.part), whole);
  }
  return n(row, def.from) - n(row, def.minus);
}

/// The label, alignment and shape of one output key, whichever of the three things it is: a metric,
/// a column worked out from its neighbours, or a field read straight off the row.
export function columnIn(catalog: Catalog, source: string, metrics: Metric[], key: string): Column {
  const fields = catalog.sources[source]?.fields ?? {};
  const metric = metrics.find((one) => aliasOf(one) === key);
  if (metric) {
    const field = fields[metric.field];
    const counting = COUNTING.includes(metric.agg);
    const align = metric.align ?? (counting ? 'right' : field?.align);
    const shape = metric.shape ?? (counting ? 'int' : (field?.unit ?? field?.shape));
    return {
      key,
      label: metric.label ?? field?.label ?? key,
      ...(align ? { align } : {}),
      ...(shape ? { shape } : {}),
    };
  }
  const one = catalog.derived[key];
  if (one) {
    const shape = one.op === 'share' ? 'text' : one.unit;
    return {
      key,
      label: one.label,
      ...(one.align ? { align: one.align } : {}),
      ...(shape ? { shape } : {}),
    };
  }
  const field = fields[key];
  const shape = field?.unit ?? field?.shape;
  return {
    key,
    label: field?.label ?? key,
    ...(field?.align ? { align: field.align } : {}),
    ...(shape ? { shape } : {}),
  };
}
