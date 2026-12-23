// How a report's cells and headers read, from the shape the server gives each column. Values stay
// raw in the result, so sorting and export see numbers; only what is drawn is formatted here.

import { roundConverted } from '@routly/contract';
import type { ReportResult } from '@/api';
import { iso, MINUTE_MS, SECOND_MS, stampMs } from '@/domain/time';
import {
  at,
  currentMeasurement,
  dist,
  hours,
  num,
  readingUnits,
  showDistance,
  showSpeed,
  size,
  span,
  speed,
  timeZone,
} from '@/format';

import { readerZoneName } from '@/readerZone';

type Column = ReportResult['columns'][number];
type Cell = string | number;

/// The person's own distance and speed units.
const distanceUnit = () => readingUnits().distance;
const speedUnit = () => readingUnits().speed;
/// The figure without its unit; a space inside the figure is a no-break one, so it stays whole.
const figure = (text: string) => text.split(' ')[0] as string;

/// The unit a number is in as the file carries it; the distance and speed columns use the person's.
const FILE_UNITS: Partial<Record<NonNullable<Column['shape']>, string>> = {
  hours: 'h',
  min: 'min',
  sec: 's',
  bytes: 'bytes',
};

/**
 * A column's heading. On screen only the figures that stay bare carry a unit: durations, sizes and
 * hours write theirs in each cell. A file holds the raw numbers, so its heading names the raw unit,
 * and the zone its times are written in and its days are cut in. The server cuts the days, so where
 * this browser does not know that zone and writes times in its own, a day names its zone on screen too.
 */
export function heading(column: Column, forFile = false): string {
  const { key, shape, label } = column;
  if (key === 'day' && (forFile || readerZoneName() !== timeZone()))
    return `${label} (${readerZoneName()})`;
  if (forFile) {
    if (shape === 'stamp') return `${label} (${timeZone()})`;
    if (shape === 'km') return `${label} (${distanceUnit()})`;
    if (shape === 'kmh') return `${label} (${speedUnit()})`;
    const unit = shape && FILE_UNITS[shape];
    return unit ? `${label} (${unit})` : label;
  }
  if (shape === 'km') return `${label} (${distanceUnit()})`;
  if (shape === 'kmh') return `${label} (${speedUnit()})`;
  return label;
}

export function format(value: Cell, shape: Column['shape']): Cell {
  if (typeof value === 'string') {
    const when = shape === 'stamp' ? stampMs(value) : null;
    return when === null ? value : at(iso(when));
  }
  switch (shape) {
    case 'km':
      return figure(dist(value));
    case 'num1':
      return num(value, 1);
    case 'kmh':
      return figure(speed(value));
    case 'int':
      return num(value);
    case 'hours':
      return hours(value);
    case 'min':
      return value < 1 ? '0m' : span(value * MINUTE_MS);
    case 'sec':
      return span(value * SECOND_MS);
    case 'bytes':
      return size(value);
    default:
      return value;
  }
}

/// A file cell in the person's units for a distance or speed column, else the value as it stands.
export function fileCell(column: Column, value: Cell): Cell {
  if (typeof value !== 'number') return value;
  const measurement = currentMeasurement();
  if (column.shape === 'km') {
    return roundConverted(showDistance(value), measurement.distance !== 'km');
  }
  if (column.shape === 'kmh') {
    return roundConverted(showSpeed(value), measurement.speed !== 'kmh');
  }
  return value;
}

/// A camera that needs somebody to look at it: a failing or missing card, a blocked lens.
const ALARMS: Record<string, string[]> = { sd: ['failing', 'missing'], obstructed: ['yes'] };
export const alarming = (key: string, value: Cell | undefined) =>
  ALARMS[key]?.includes(String(value)) ?? false;
