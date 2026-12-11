import { type Catalog, columnIn, type Field } from '../catalog.js';
import { COUNTING, type Column, type Metric, type Shape, type Source } from '../spec.js';

export type Shapes = {
  sources: Catalog['sources'];
  derived: Catalog['derived'];
  dimensions: Catalog['dimensions'];
  SOURCES: Source[];
  DIMENSIONS: string[];
  FIELDS: Record<Source, Field[]>;
  groupLevels: number;
  mostBuckets: number;
  mostDays: number;
  fieldsOf: (source: Source) => Field[];
  fieldOf: (source: Source, key: string) => Field | undefined;
  dimField: (name: string) => string;
  shapeOf: (source: Source, metric: Metric) => Shape;
  columnOf: (source: Source, metrics: Metric[], key: string) => Column;
};

export function shapesOf(
  catalog: Catalog,
  groupLevels: number,
  mostBuckets: number,
  mostDays: number,
): Shapes {
  const { sources, derived, dimensions } = catalog;
  const SOURCES: Source[] = Object.keys(sources);
  const DIMENSIONS: string[] = Object.keys(dimensions);
  const FIELDS: Record<Source, Field[]> = Object.fromEntries(
    Object.entries(sources).map(([source, def]) => [
      source,
      Object.entries(def.fields).map(([key, { unit: _unit, ...field }]) => ({ key, ...field })),
    ]),
  );

  const fieldsOf = (source: Source): Field[] => FIELDS[source] ?? [];
  const fieldOf = (source: Source, key: string): Field | undefined =>
    fieldsOf(source).find((one) => one.key === key);
  const dimField = (name: string) => dimensions[name] ?? name;

  const shapeOf = (source: Source, metric: Metric): Shape => {
    if (metric.shape) return metric.shape;
    if (COUNTING.includes(metric.agg)) return 'int';
    return fieldOf(source, metric.field)?.shape ?? 'text';
  };

  const columnOf = (source: Source, metrics: Metric[], key: string): Column =>
    columnIn(catalog, source, metrics, key);

  return {
    sources,
    derived,
    dimensions,
    SOURCES,
    DIMENSIONS,
    FIELDS,
    groupLevels,
    mostBuckets,
    mostDays,
    fieldsOf,
    fieldOf,
    dimField,
    shapeOf,
    columnOf,
  };
}
