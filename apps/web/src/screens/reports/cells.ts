// How a report's cells and headers read, from the shape the server gives each column. Values stay
// raw in the result, so sorting and export see numbers; only what is drawn is formatted here.

import { isMeasuredShape, shapeUnit, shownShape } from '@routly/contract/plain';
import type { ReportResult } from '@/api';
import { iso, MINUTE_MS, SECOND_MS, stampMs } from '@/domain/time';
import {
  at,
  currentMeasurement,
  dist,
  hours,
  num,
  size,
  span,
  speed,
  temperature,
  timeZone,
} from '@/format';

import { readerZoneName } from '@/readerZone';

type Column = ReportResult['columns'][number];
type Cell = string | number;

/// The figure without its unit; a space inside the figure is a no-break one, so it stays whole.
const figure = (text: string) => text.split(' ')[0] as string;

/// The unit a number is in as the file carries it; distance, speed and temperature columns use the person's.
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
  if ((key === 'day' || column.timeBucket) && (forFile || readerZoneName() !== timeZone()))
    return `${label} (${readerZoneName()})`;
  if (forFile) {
    if (shape === 'stamp') return `${label} (${timeZone()})`;
    const unit = isMeasuredShape(shape)
      ? shapeUnit(shape, currentMeasurement())
      : shape && FILE_UNITS[shape];
    return unit ? `${label} (${unit})` : label;
  }
  return isMeasuredShape(shape) ? `${label} (${shapeUnit(shape, currentMeasurement())})` : label;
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
    case 'celsius':
      return figure(temperature(value));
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

/// A file cell in the person's units for a distance, speed or temperature column, else the value as it stands.
export function fileCell(column: Column, value: Cell): Cell {
  if (typeof value !== 'number' || !isMeasuredShape(column.shape)) return value;
  return shownShape(column.shape, value, currentMeasurement());
}

/// A camera that needs somebody to look at it: a failing or missing card, a blocked lens.
const ALARMS: Record<string, string[]> = { sd: ['failing', 'missing'], obstructed: ['yes'] };
export const alarming = (key: string, value: Cell | undefined) =>
  ALARMS[key]?.includes(String(value)) ?? false;
