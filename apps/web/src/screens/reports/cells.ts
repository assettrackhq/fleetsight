// How a report's cells and headers read, from the shape the server gives each column. Values stay
// raw in the result, so sorting and export see numbers; only what is drawn is formatted here.

import type { ReportResult } from '@/api';
import { iso, MINUTE_MS, SECOND_MS, stampMs } from '@/domain/time';
import { at, dist, hours, num, size, span, speed, timeZone } from '@/format';

type Column = ReportResult['columns'][number];
type Cell = string | number;

/// The install's own distance and speed units, read off the formatters that apply the setting.
const distanceUnit = () => dist(0).split(' ')[1] as string;
const speedUnit = () => speed(0).split(' ')[1] as string;
/// The figure without its unit; a space inside the figure is a no-break one, so it stays whole.
const figure = (text: string) => text.split(' ')[0] as string;

/// The unit a number is in as the file carries it: the install's distance setting does not reach it.
const FILE_UNITS: Partial<Record<NonNullable<Column['shape']>, string>> = {
  km: 'km',
  kmh: 'km/h',
  hours: 'h',
  min: 'min',
  sec: 's',
  bytes: 'bytes',
};

/**
 * A column's heading. On screen only the figures that stay bare carry a unit: durations, sizes and
 * hours write theirs in each cell. A file holds the raw numbers, so its heading names the raw unit,
 * and the zone its times are written in.
 */
export function heading(column: Column, forFile = false): string {
  const { shape, label } = column;
  if (forFile) {
    if (shape === 'stamp') return `${label} (${timeZone()})`;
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

/// A camera that needs somebody to look at it: a failing or missing card, a blocked lens.
const ALARMS: Record<string, string[]> = { sd: ['failing', 'missing'], obstructed: ['yes'] };
export const alarming = (key: string, value: Cell | undefined) =>
  ALARMS[key]?.includes(String(value)) ?? false;
