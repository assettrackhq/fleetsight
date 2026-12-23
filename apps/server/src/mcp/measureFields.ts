// Field narrowing after conversion: rows convert whole so converters still see their siblings,
// then the caller's fields narrow the converted rows and `units` names only what is left.
import { isMeasuredShape, MEASURED_SHAPES, type Measurement } from '@routly/contract';
import { fieldShape, isObject, type Quantity, type Seen, unitSummary } from './measure.js';
import { pick } from './shapes.js';

type QuantityPath = { path: string[]; quantity: Quantity };

function hasPath(value: unknown, path: string[]): boolean {
  let current = value;
  for (const part of path) {
    if (current === null || typeof current !== 'object') return false;
    if (!Object.hasOwn(current, part)) return false;
    current = (current as Record<string, unknown>)[part];
  }
  return current !== undefined;
}

function unitPaths(row: Record<string, unknown>): QuantityPath[] {
  const out: QuantityPath[] = [];
  if (isObject(row.position) && typeof row.position.speed === 'number') {
    out.push({ path: ['position', 'speed'], quantity: 'speed' });
  }
  if (typeof row.odometer === 'number') out.push({ path: ['odometer'], quantity: 'distance' });
  if (typeof row.distanceToday === 'number') {
    out.push({ path: ['distanceToday'], quantity: 'distance' });
  }
  if (isObject(row.trip) && isObject(row.trip.settings)) {
    if (typeof row.trip.settings.moving === 'number') {
      out.push({ path: ['trip', 'settings', 'moving'], quantity: 'speed' });
    }
    if (typeof row.trip.settings.least === 'number') {
      out.push({ path: ['trip', 'settings', 'least'], quantity: 'distance' });
    }
  }
  return out;
}

function alertPaths(row: Record<string, unknown>): QuantityPath[] {
  const conditions: [string[], unknown][] = [];
  if (row.trigger !== undefined) conditions.push([['trigger'], row.trigger]);
  if (Array.isArray(row.filters)) {
    row.filters.forEach((one, i) => {
      conditions.push([['filters', String(i)], one]);
    });
  }
  const out: QuantityPath[] = [];
  for (const [base, condition] of conditions) {
    if (!isObject(condition) || condition.kind !== 'speed') continue;
    for (const key of ['above', 'below']) {
      if (typeof condition[key] === 'number') {
        out.push({ path: [...base, key], quantity: 'speed' });
      }
    }
  }
  return out;
}

function filterPaths(value: unknown, base: string[], source: string): QuantityPath[] {
  if (Array.isArray(value)) {
    return value.flatMap((one, i) => filterPaths(one, [...base, String(i)], source));
  }
  if (!isObject(value)) return [];
  if (Array.isArray(value.all) || Array.isArray(value.any)) {
    const out: QuantityPath[] = [];
    if (Array.isArray(value.all)) {
      out.push(...filterPaths(value.all, [...base, 'all'], source));
    }
    if (Array.isArray(value.any)) {
      out.push(...filterPaths(value.any, [...base, 'any'], source));
    }
    return out;
  }
  const shape = fieldShape(source, value.field);
  if (!shape || value.value === undefined) return [];
  return [{ path: [...base, 'value'], quantity: MEASURED_SHAPES[shape] }];
}

function specPaths(value: unknown, base: string[]): QuantityPath[] {
  if (!isObject(value)) return [];
  const source = typeof value.source === 'string' ? value.source : '';
  const out: QuantityPath[] = [];
  if (Array.isArray(value.filter))
    out.push(...filterPaths(value.filter, [...base, 'filter'], source));
  if (Array.isArray(value.metrics)) {
    value.metrics.forEach((metric, i) => {
      if (isObject(metric) && Array.isArray(metric.where)) {
        out.push(...filterPaths(metric.where, [...base, 'metrics', String(i), 'where'], source));
      }
    });
  }
  return out;
}

function quantityPaths(tool: string, row: Record<string, unknown>): QuantityPath[] {
  switch (tool) {
    case 'list_units':
      return unitPaths(row);
    case 'list_alerts':
      return alertPaths(row);
    case 'alert_firings': {
      if (!isObject(row.trigger)) return [];
      const out: QuantityPath[] = [];
      if (typeof row.trigger.speed === 'number') {
        out.push({ path: ['trigger', 'speed'], quantity: 'speed' });
      }
      if (typeof row.trigger.maxSpeed === 'number') {
        out.push({ path: ['trigger', 'maxSpeed'], quantity: 'speed' });
      }
      if (typeof row.trigger.distance === 'number') {
        out.push({ path: ['trigger', 'distance'], quantity: 'distance' });
      }
      return out;
    }
    case 'list_events': {
      if (!isObject(row.event)) return [];
      const { position, weather } = row.event;
      const out: QuantityPath[] = [];
      if (isObject(position) && typeof position.speed === 'number') {
        out.push({ path: ['event', 'position', 'speed'], quantity: 'speed' });
      }
      if (isObject(weather)) {
        out.push({ path: ['event', 'weather', 'temperature'], quantity: 'temperature' });
      }
      return out;
    }
    case 'find_nearest_units':
      return typeof row.distance === 'number' ? [{ path: ['distance'], quantity: 'distance' }] : [];
    case 'list_trips': {
      const out: QuantityPath[] = [];
      if (typeof row.distance === 'number') out.push({ path: ['distance'], quantity: 'distance' });
      if (typeof row.maxSpeed === 'number') out.push({ path: ['maxSpeed'], quantity: 'speed' });
      if (typeof row.avgSpeed === 'number') out.push({ path: ['avgSpeed'], quantity: 'speed' });
      return out;
    }
    case 'list_saved_reports':
      return specPaths(row.spec, ['spec']);
    case 'list_audit': {
      if (!isObject(row.detail) || !isObject(row.detail.trip)) return [];
      const out: QuantityPath[] = [];
      if (typeof row.detail.trip.moving === 'number') {
        out.push({ path: ['detail', 'trip', 'moving'], quantity: 'speed' });
      }
      if (typeof row.detail.trip.least === 'number') {
        out.push({ path: ['detail', 'trip', 'least'], quantity: 'distance' });
      }
      return out;
    }
    default:
      return [];
  }
}

/// Narrow every converted row to the caller's fields and name only the quantities left in the
/// narrowed answer, including the columns of a report-like answer.
export function narrowAnswer(
  tool: string,
  data: Record<string, unknown>,
  fields: string[],
  measurement: Measurement,
): Record<string, unknown> {
  const full = Array.isArray(data.rows) ? (data.rows as unknown[]) : [];
  const rows = full.map((row) => (isObject(row) ? pick(row, fields) : row));
  const seen: Seen = new Set();
  full.forEach((row, i) => {
    if (!isObject(row)) return;
    for (const { path, quantity } of quantityPaths(tool, row)) {
      if (hasPath(rows[i], path)) seen.add(quantity);
    }
  });
  if (tool === 'get_idling' && Array.isArray(data.columns)) {
    for (const column of data.columns) {
      if (isObject(column) && isMeasuredShape(column.shape)) {
        seen.add(MEASURED_SHAPES[column.shape]);
      }
    }
  }
  const out: Record<string, unknown> = { ...data, rows };
  delete out.units;
  if (seen.size > 0) out.units = unitSummary(seen, measurement);
  return out;
}
