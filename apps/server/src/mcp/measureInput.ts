// Owner-unit MCP inputs converted to the metric values the handlers and the domain expect.
import { fromDistance, fromSpeed, type Measurement } from '@routly/contract';
import { FLEET_CATALOG } from '../reports/fleet/catalog.js';
import { isObject } from './measure.js';

function conditionIn(value: unknown, measurement: Measurement): unknown {
  if (!isObject(value)) return value;
  const out = { ...value };
  if (out.kind === 'speed') {
    for (const key of ['above', 'below']) {
      if (typeof out[key] === 'number') {
        out[key] = fromSpeed(out[key] as number, measurement.speed);
      }
    }
  }
  return out;
}

function alertIn(value: unknown, measurement: Measurement): unknown {
  if (!isObject(value)) return value;
  const out = { ...value };
  if (out.trigger !== undefined) out.trigger = conditionIn(out.trigger, measurement);
  if (Array.isArray(out.filters)) {
    out.filters = out.filters.map((one) => conditionIn(one, measurement));
  }
  return out;
}

function filterIn(value: unknown, measurement: Measurement, source: string): unknown {
  if (Array.isArray(value)) return value.map((one) => filterIn(one, measurement, source));
  if (!isObject(value)) return value;
  if (Array.isArray(value.all)) {
    return { ...value, all: value.all.map((one) => filterIn(one, measurement, source)) };
  }
  if (Array.isArray(value.any)) {
    return { ...value, any: value.any.map((one) => filterIn(one, measurement, source)) };
  }
  const field = typeof value.field === 'string' ? value.field : '';
  const unit = FLEET_CATALOG.sources[source as keyof typeof FLEET_CATALOG.sources]?.fields[
    field as never
  ] as { unit?: 'km' | 'kmh' } | undefined;
  if (!unit?.unit || value.value === undefined) return value;
  const convert = (one: unknown) =>
    typeof one !== 'number'
      ? one
      : unit.unit === 'km'
        ? fromDistance(one, measurement.distance)
        : fromSpeed(one, measurement.speed);
  return {
    ...value,
    value: Array.isArray(value.value) ? value.value.map(convert) : convert(value.value),
  };
}

function specIn(value: unknown, measurement: Measurement): unknown {
  if (!isObject(value) || typeof value.source !== 'string') return value;
  const out = { ...value };
  if (Array.isArray(out.filter)) {
    out.filter = out.filter.map((one) => filterIn(one, measurement, value.source as string));
  }
  if (Array.isArray(out.metrics)) {
    out.metrics = out.metrics.map((metric) => {
      if (!isObject(metric) || !Array.isArray(metric.where)) return metric;
      return {
        ...metric,
        where: metric.where.map((one) => filterIn(one, measurement, value.source as string)),
      };
    });
  }
  return out;
}

/// Walk a dashboard definition for every report spec inside it and convert its filters.
function definitionIn(value: unknown, measurement: Measurement): unknown {
  if (Array.isArray(value)) return value.map((one) => definitionIn(one, measurement));
  if (!isObject(value)) return value;
  if (typeof value.source === 'string') return specIn(value, measurement);
  return Object.fromEntries(
    Object.entries(value).map(([key, inner]) => [key, definitionIn(inner, measurement)]),
  );
}

/// The input a tool receives, with every owner-unit value converted to metric before the handler
/// or the domain sees it.
export function inputFor(
  tool: string,
  input: Record<string, unknown>,
  measurement: Measurement,
): Record<string, unknown> {
  switch (tool) {
    case 'find_nearest_units': {
      if (typeof input.within !== 'number') return input;
      return { ...input, within: fromDistance(input.within, measurement.distance) };
    }
    case 'save_alert':
      return alertIn(input, measurement) as Record<string, unknown>;
    case 'test_alert':
      return input.alert === undefined
        ? input
        : { ...input, alert: alertIn(input.alert, measurement) };
    case 'update_unit': {
      if (!isObject(input.trip)) return input;
      const trip = { ...input.trip };
      if (trip.moving === null) {
        trip.movingKmh = null;
        delete trip.moving;
      } else if (typeof trip.moving === 'number') {
        trip.movingKmh = fromSpeed(trip.moving, measurement.speed);
        delete trip.moving;
      }
      if (trip.least === null) {
        trip.leastKm = null;
        delete trip.least;
      } else if (typeof trip.least === 'number') {
        trip.leastKm = fromDistance(trip.least, measurement.distance);
        delete trip.least;
      }
      return { ...input, trip };
    }
    case 'save_report':
      return input.spec === undefined ? input : { ...input, spec: specIn(input.spec, measurement) };
    case 'update_saved_report':
      return input.spec === undefined ? input : { ...input, spec: specIn(input.spec, measurement) };
    case 'run_report':
      return input.spec === undefined ? input : { ...input, spec: specIn(input.spec, measurement) };
    case 'save_dashboard':
    case 'update_dashboard':
      return input.definition === undefined
        ? input
        : { ...input, definition: definitionIn(input.definition, measurement) };
    default:
      return input;
  }
}
