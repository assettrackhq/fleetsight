// One place where an MCP tool answer crosses into the owner's units: each answer that carries a
// speed, distance, volume or temperature is converted, names the unit of every quantity it carries,
// and refusals name range limits in the owner's units too.
import {
  type Measurement,
  measurementUnits,
  roundConverted,
  TRIP_RANGES,
  toDistance,
  toSpeed,
  UNIT_TEXT,
} from '@routly/contract';
import { isObject, note, type Seen, unitSummary } from './measure.js';
import {
  alertOut,
  auditOut,
  eventCardOut,
  firingOut,
  sensorOut,
  seriesOut,
  tripOut,
  unitOut,
} from './measureAnswers.js';
import { narrowAnswer } from './measureFields.js';
import { definitionOut, reportOut, specOut } from './measureReport.js';
import { type Answer, redact } from './wire.js';

function reportRowOut(
  value: unknown,
  measurement: Measurement,
  seen: Seen,
  kind: 'report' | 'dashboard',
): unknown {
  if (!isObject(value)) return value;
  if (kind === 'report') return reportOut(value, measurement, seen);
  if (!Array.isArray(value.widgets)) return value;
  return {
    ...value,
    widgets: value.widgets.map((widget) => {
      if (!isObject(widget) || widget.answer === undefined) return widget;
      return { ...widget, answer: reportOut(widget.answer, measurement, seen) };
    }),
  };
}

/// The answer a caller receives: metric fields converted to the owner's units, metric suffixes
/// dropped from their names, and `units` naming each quantity the answer carries. Rows convert
/// whole, then `fields` narrows them, so converters still see their siblings.
export function answerFor(
  tool: string,
  answer: Answer,
  measurement: Measurement,
  input?: Record<string, unknown>,
): Answer {
  if (answer.isError) return refusalFor(tool, answer, measurement);
  const seen: Seen = new Set();
  const data = answer.structuredContent;
  if (data === undefined) return answer;
  let out: Record<string, unknown>;
  switch (tool) {
    case 'list_units':
      out = Array.isArray(data.rows)
        ? { ...data, rows: data.rows.map((row) => unitOut(row, measurement, seen)) }
        : data;
      break;
    case 'get_unit':
      out = isObject(data.unit) ? { ...data, unit: unitOut(data.unit, measurement, seen) } : data;
      break;
    case 'list_trips':
      out = Array.isArray(data.rows)
        ? { ...data, rows: data.rows.map((row) => tripOut(row, measurement, seen)) }
        : data;
      break;
    case 'find_nearest_units':
      out = Array.isArray(data.rows)
        ? {
            ...data,
            rows: data.rows.map((row) => {
              if (!isObject(row) || typeof row.distanceKm !== 'number') return row;
              const { distanceKm, ...rest } = row;
              note(seen, 'distance');
              return {
                ...rest,
                distance: roundConverted(
                  toDistance(distanceKm, measurement.distance),
                  measurement.distance !== 'km',
                ),
              };
            }),
          }
        : data;
      break;
    case 'list_events':
      out = Array.isArray(data.rows)
        ? { ...data, rows: data.rows.map((row) => eventCardOut(row, measurement, seen)) }
        : data;
      break;
    case 'get_event':
      out = eventCardOut(data, measurement, seen) as Record<string, unknown>;
      break;
    case 'get_fleet_digest':
      if (isObject(data.driving) && typeof data.driving.distanceKm === 'number') {
        const { distanceKm, ...driving } = data.driving;
        note(seen, 'distance');
        out = {
          ...data,
          driving: {
            ...driving,
            distance: roundConverted(
              toDistance(distanceKm, measurement.distance),
              measurement.distance !== 'km',
            ),
          },
        };
      } else out = data;
      break;
    case 'list_alerts':
      out = Array.isArray(data.rows)
        ? { ...data, rows: data.rows.map((row) => alertOut(row, measurement, seen)) }
        : data;
      break;
    case 'save_alert':
      out = alertOut(data, measurement, seen) as Record<string, unknown>;
      break;
    case 'alert_firings':
      out = Array.isArray(data.rows)
        ? { ...data, rows: data.rows.map((row) => firingOut(row, measurement, seen)) }
        : data;
      break;
    case 'test_alert':
      out = Array.isArray(data.firings)
        ? { ...data, firings: data.firings.map((one) => firingOut(one, measurement, seen)) }
        : data;
      break;
    case 'read_sensors':
      if (Array.isArray(data.readings)) {
        out = {
          ...data,
          readings: data.readings.map((one) => sensorOut(one, measurement, seen)),
        };
      } else if (Array.isArray(data.sensors)) {
        out = seriesOut(data, measurement, seen) as Record<string, unknown>;
      } else out = data;
      break;
    case 'get_idling':
    case 'run_report':
      out = reportOut(data, measurement, seen);
      break;
    case 'run_dashboard':
      out = reportRowOut(data, measurement, seen, 'dashboard') as Record<string, unknown>;
      break;
    case 'list_dashboards':
      out =
        data.definition === undefined
          ? data
          : { ...data, definition: definitionOut(data.definition, measurement, seen) };
      break;
    case 'list_saved_reports':
      out = Array.isArray(data.rows)
        ? {
            ...data,
            rows: data.rows.map((row) =>
              isObject(row) && row.spec !== undefined
                ? { ...row, spec: specOut(row.spec, measurement, seen) }
                : row,
            ),
          }
        : data;
      break;
    case 'list_audit':
      out = Array.isArray(data.rows)
        ? { ...data, rows: data.rows.map((row) => auditOut(row, measurement, seen)) }
        : data;
      break;
    case 'save_report':
    case 'update_saved_report':
      out =
        data.spec === undefined ? data : { ...data, spec: specOut(data.spec, measurement, seen) };
      break;
    case 'get_settings': {
      const units = measurementUnits(measurement);
      const said = answer.content[0]?.text ?? '';
      const unitsNote = `Every tool answers and takes values in these units: speed ${units.speed}, distance ${units.distance}, volume ${units.volume}, temperature ${units.temperature}.`;
      return {
        ...answer,
        content: [{ type: 'text', text: redact(`${said} ${unitsNote}`) }],
        structuredContent: { ...data, measurement },
      };
    }
    default:
      out = data;
  }
  const fields = Array.isArray(input?.fields)
    ? input.fields.filter((field): field is string => typeof field === 'string')
    : [];
  if (fields.length > 0 && Array.isArray(out.rows)) {
    out = narrowAnswer(tool, out, fields, measurement);
  } else if (seen.size > 0) {
    const alertUnits = isObject(out.units) && ('unitIds' in out.units || 'groupIds' in out.units);
    if (!alertUnits) out = { ...out, units: unitSummary(seen, measurement) };
  }
  return { ...answer, structuredContent: out };
}

const limitMin = (value: number) => Math.ceil(value * 1000) / 1000;
const limitMax = (value: number) => Math.floor(value * 1000) / 1000;

function tripError(error: string, measurement: Measurement): string {
  if (/^trip\.movingKmh is a (?:whole )?number from [\d.]+ to [\d.]+$/.test(error)) {
    const min = toSpeed(TRIP_RANGES.movingKmh.min, measurement.speed);
    const max = toSpeed(TRIP_RANGES.movingKmh.max, measurement.speed);
    return `trip.moving is a number from ${limitMin(min)} to ${limitMax(max)} ${UNIT_TEXT.speed[measurement.speed]}`;
  }
  if (/^trip\.leastKm is a (?:whole )?number from [\d.]+ to [\d.]+$/.test(error)) {
    const min = toDistance(TRIP_RANGES.leastKm.min, measurement.distance);
    const max = toDistance(TRIP_RANGES.leastKm.max, measurement.distance);
    return `trip.least is a number from ${limitMin(min)} to ${limitMax(max)} ${UNIT_TEXT.distance[measurement.distance]}`;
  }
  return error.replaceAll('trip.movingKmh', 'trip.moving').replaceAll('trip.leastKm', 'trip.least');
}

function refusalFor(tool: string, answer: Answer, measurement: Measurement): Answer {
  const data = answer.structuredContent;
  if (!data || typeof data.error !== 'string') return answer;
  let error = data.error;
  if (tool === 'update_unit') error = tripError(error, measurement);
  if (tool === 'save_alert' || tool === 'test_alert') {
    const unit = UNIT_TEXT.speed[measurement.speed];
    error = error.replace(/Too small: expected number to be >=0/g, `must be at least 0 ${unit}`);
  }
  if (error === data.error) return answer;
  const hint = typeof data.hint === 'string' ? data.hint : '';
  return {
    ...answer,
    content: [{ type: 'text', text: redact(`${error} ${hint}`) }],
    structuredContent: { ...data, error: redact(error) },
  };
}

/// A resource's JSON body goes through the same unit conversion as a tool answer.
export function resourceFor(
  kind: 'unit' | 'event',
  data: Record<string, unknown>,
  measurement: Measurement,
): Record<string, unknown> {
  const seen: Seen = new Set();
  const out =
    kind === 'unit'
      ? (unitOut(data, measurement, seen) as Record<string, unknown>)
      : (eventCardOut(data, measurement, seen) as Record<string, unknown>);
  return seen.size > 0 ? { ...out, units: unitSummary(seen, measurement) } : out;
}
