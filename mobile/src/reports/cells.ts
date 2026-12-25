// A report answer's cells as a reader sees them. The server keeps numbers raw; the shape a column
// names says how its figure is written, and the person's units decide distance, speed and heat.
import type { Measurement, ResultColumn } from '@/api/schema';
import { bytes, dateTime, distance, duration, speed } from '@/lib/format';

export type Cell = string | number;
type Column = ResultColumn;

const STAMP = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})$/;

const number = (value: number, digits: number): string =>
  new Intl.NumberFormat(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: digits,
  }).format(value);

const minutes = (value: number): string => {
  if (value < 1) return '0m';
  const whole = Math.round(value);
  if (whole < 60) return `${whole} min`;
  const hours = Math.floor(whole / 60);
  return `${hours} h ${whole % 60} min`;
};

const temperature = (value: number, units: Measurement): string => {
  const shown = units.temperature === 'f' ? (value * 9) / 5 + 32 : value;
  return `${number(shown, 1)} ${units.temperature === 'f' ? '°F' : '°C'}`;
};

/** One cell's text. An empty string stays empty and a zero stays zero. */
export function cellText(
  value: Cell | undefined,
  column: Column,
  units: Measurement,
  zone?: string,
): string {
  if (value === undefined) return '—';
  if (typeof value === 'string') {
    if (column.shape !== 'stamp') return value;
    const [, day, clock] = STAMP.exec(value) ?? [];
    if (!day) return value;
    return dateTime(`${day}T${clock}:00.000Z`, zone);
  }
  switch (column.shape) {
    case 'int':
      return number(value, 0);
    case 'num1':
      return number(value, 1);
    case 'min':
      return minutes(value);
    case 'sec':
      return duration(value * 1000);
    case 'km':
      return distance(value, units);
    case 'kmh':
      return speed(value, units);
    case 'celsius':
      return temperature(value, units);
    case 'hours':
      return `${number(value, 1)} h`;
    case 'bytes':
      return bytes(value);
    case 'stamp':
    case 'text':
    case undefined:
      return String(value);
  }
}

export const aligned = (column: Column): 'right' | 'left' =>
  column.align === 'right' ? 'right' : 'left';

/** The columns whose figures are not plain text, in the order the answer named them. */
export const numericColumns = (columns: Column[]): Column[] =>
  columns.filter((column) => column.align === 'right' || Boolean(column.shape && column.shape !== 'text'));

export const isNumericCell = (column: Column, value: Cell | undefined): boolean =>
  typeof value === 'number' ||
  (column.align === 'right' && value !== undefined && Number.isFinite(Number(value)));
