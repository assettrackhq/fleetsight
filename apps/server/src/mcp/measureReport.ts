// Report specs and answers converted across the MCP boundary: field ids stay identifiers, filter
// values and result cells move between the owner's units and the stored metric ones.
import {
  isMeasuredShape,
  MEASURED_SHAPES,
  type MeasuredShape,
  type Measurement,
  shapeUnit,
  shownShape,
  toShape,
} from '@routly/contract';
import {
  fieldShape,
  filterNumber,
  isObject,
  note,
  type Seen,
  stripUnit,
  unitSummary,
} from './measure.js';

export function filterOut(
  value: unknown,
  measurement: Measurement,
  source: string,
  seen: Seen,
): unknown {
  if (Array.isArray(value)) return value.map((one) => filterOut(one, measurement, source, seen));
  if (!isObject(value)) return value;
  if (Array.isArray(value.all) || Array.isArray(value.any)) {
    const out = { ...value };
    if (Array.isArray(out.all)) {
      out.all = out.all.map((one) => filterOut(one, measurement, source, seen));
    }
    if (Array.isArray(out.any)) {
      out.any = out.any.map((one) => filterOut(one, measurement, source, seen));
    }
    return out;
  }
  const shape = fieldShape(source, value.field);
  if (!shape || value.value === undefined) return value;
  note(seen, MEASURED_SHAPES[shape]);
  const convert = (one: unknown) => {
    const parsed = filterNumber(one);
    if (!parsed) return one;
    const converted = toShape(shape, parsed.value, measurement);
    return parsed.string ? String(converted) : converted;
  };
  return {
    ...value,
    value: Array.isArray(value.value) ? value.value.map(convert) : convert(value.value),
  };
}

/// A saved report's spec read out to the owner: field ids unchanged, filter values in their units.
export function specOut(value: unknown, measurement: Measurement, seen: Seen): unknown {
  if (!isObject(value) || typeof value.source !== 'string') return value;
  const out = { ...value };
  if (Array.isArray(out.filter)) {
    out.filter = out.filter.map((one) => filterOut(one, measurement, value.source as string, seen));
  }
  if (Array.isArray(out.metrics)) {
    out.metrics = out.metrics.map((metric) => {
      if (!isObject(metric) || !Array.isArray(metric.where)) return metric;
      return {
        ...metric,
        where: metric.where.map((one) => filterOut(one, measurement, value.source as string, seen)),
      };
    });
  }
  return out;
}

/// Walk a dashboard definition for every report spec inside it and convert its filters out to the
/// owner's units, mirroring `definitionIn` in measureInput: field ids unchanged, values in their units.
export function definitionOut(value: unknown, measurement: Measurement, seen: Seen): unknown {
  if (Array.isArray(value)) return value.map((one) => definitionOut(one, measurement, seen));
  if (!isObject(value)) return value;
  if (typeof value.source === 'string') return specOut(value, measurement, seen);
  return Object.fromEntries(
    Object.entries(value).map(([key, inner]) => [key, definitionOut(inner, measurement, seen)]),
  );
}

/// A report answer converted to the owner's units. Metric-suffixed column keys drop the suffix
/// unless that would collide with another column, headers name the unit, and the answer carries
/// `units` for the quantities its columns hold.
export function reportOut(
  value: unknown,
  measurement: Measurement,
  seen: Seen,
): Record<string, unknown> {
  const answer = value as Record<string, unknown>;
  const local: Seen = new Set();
  const originals = Array.isArray(answer.columns)
    ? (answer.columns as Record<string, unknown>[])
    : [];
  const taken = new Set(originals.map((column) => String(column.key)));
  const renames = new Map<string, string>();
  for (const column of originals) {
    if (!isMeasuredShape(column.shape)) continue;
    const key = String(column.key);
    const candidate = stripUnit(key, column.shape);
    if (candidate !== key && !taken.has(candidate)) {
      renames.set(key, candidate);
      taken.add(candidate);
    }
  }
  const shapes = new Map<string, MeasuredShape>();
  const columns = originals.map((column) => {
    const shape = column.shape;
    if (!isMeasuredShape(shape)) return column;
    const key = String(column.key);
    shapes.set(key, shape);
    note(local, MEASURED_SHAPES[shape]);
    note(seen, MEASURED_SHAPES[shape]);
    return {
      ...column,
      key: renames.get(key) ?? key,
      label: `${String(column.label ?? key)} (${shapeUnit(shape, measurement)})`,
    };
  });
  const row = (one: unknown): unknown => {
    if (!isObject(one)) return one;
    return Object.fromEntries(
      Object.entries(one).map(([key, cell]) => {
        const shape = shapes.get(key);
        const outKey = renames.get(key) ?? key;
        if (!shape || typeof cell !== 'number') return [outKey, cell];
        return [outKey, shownShape(shape, cell, measurement)];
      }),
    );
  };
  const out: Record<string, unknown> = {
    ...answer,
    columns,
    ...(Array.isArray(answer.rows) ? { rows: answer.rows.map(row) } : {}),
    ...(answer.totals === null || answer.totals === undefined
      ? {}
      : { totals: row(answer.totals) }),
  };
  if (local.size > 0) out.units = unitSummary(local, measurement);
  return out;
}
