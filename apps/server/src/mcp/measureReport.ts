// Report specs and answers converted across the MCP boundary: field ids stay identifiers, filter
// values and result cells move between the owner's units and the stored metric ones.
import { type Measurement, roundConverted, toDistance, toSpeed, UNIT_TEXT } from '@routly/contract';
import { FLEET_CATALOG } from '../reports/fleet/catalog.js';
import {
  filterNumber,
  isObject,
  note,
  type Quantity,
  type Seen,
  stripKm,
  stripKmh,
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
  if (Array.isArray(value.all)) {
    return { ...value, all: value.all.map((one) => filterOut(one, measurement, source, seen)) };
  }
  if (Array.isArray(value.any)) {
    return { ...value, any: value.any.map((one) => filterOut(one, measurement, source, seen)) };
  }
  const field = typeof value.field === 'string' ? value.field : '';
  const def = FLEET_CATALOG.sources[source as keyof typeof FLEET_CATALOG.sources]?.fields[
    field as never
  ] as { unit?: 'km' | 'kmh' } | undefined;
  if (!def?.unit || value.value === undefined) return value;
  note(seen, def.unit === 'km' ? 'distance' : 'speed');
  const convert = (one: unknown) => {
    const parsed = filterNumber(one);
    if (!parsed) return one;
    const converted =
      def.unit === 'km'
        ? toDistance(parsed.value, measurement.distance)
        : toSpeed(parsed.value, measurement.speed);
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
    if (column.shape !== 'km' && column.shape !== 'kmh') continue;
    const key = String(column.key);
    const candidate = column.shape === 'km' ? stripKm(key) : stripKmh(key);
    if (candidate !== key && !taken.has(candidate)) {
      renames.set(key, candidate);
      taken.add(candidate);
    }
  }
  const shapes = new Map<string, 'km' | 'kmh'>();
  const columns = originals.map((column) => {
    if (column.shape !== 'km' && column.shape !== 'kmh') return column;
    const shape = column.shape;
    const key = String(column.key);
    shapes.set(key, shape);
    const quantity: Quantity = shape === 'km' ? 'distance' : 'speed';
    note(local, quantity);
    note(seen, quantity);
    const unit =
      shape === 'km'
        ? UNIT_TEXT.distance[measurement.distance]
        : UNIT_TEXT.speed[measurement.speed];
    return {
      ...column,
      key: renames.get(key) ?? key,
      label: `${String(column.label ?? key)} (${unit})`,
    };
  });
  const row = (one: unknown): unknown => {
    if (!isObject(one)) return one;
    return Object.fromEntries(
      Object.entries(one).map(([key, cell]) => {
        const shape = shapes.get(key);
        const outKey = renames.get(key) ?? key;
        if (!shape || typeof cell !== 'number') return [outKey, cell];
        const converted =
          shape === 'km' ? measurement.distance !== 'km' : measurement.speed !== 'kmh';
        const shown =
          shape === 'km'
            ? toDistance(cell, measurement.distance)
            : toSpeed(cell, measurement.speed);
        return [outKey, roundConverted(shown, converted)];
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
