// A figure or a table is read as text, so a count of minutes or kilometres is written the way the
// rest of the console writes it. Charts are not given these: they read the same cells as numbers.

import { roundConverted } from '@routly/contract';
import type { RanWidget, ReportResult } from '@/api';
import { iso, MINUTE_MS, SECOND_MS, stampMs } from '@/domain/time';
import {
  at,
  currentMeasurement,
  dist,
  hours,
  showDistance,
  showSpeed,
  size,
  span,
  speed,
} from '@/format';

type Column = ReportResult['columns'][number];
type Writer = (n: number) => string;

/// How a numeric cell in each unit shape is written. A column's shape names its unit; its key does
/// not, because a metric can be aliased to any key.
const BY_SHAPE = {
  min: (n: number) => (n < 1 ? '0m' : span(n * MINUTE_MS)),
  kmh: speed,
  km: dist,
  hours,
  sec: (n: number) => span(n * SECOND_MS),
  bytes: size,
};

type Shape = keyof typeof BY_SHAPE;

/// Only answers without a shape fall back to the key's suffix.
const KEYED: [RegExp, Shape][] = [
  [/Min$/, 'min'],
  [/Kmh$/, 'kmh'],
  [/Km$/, 'km'],
  [/Hours$/, 'hours'],
];

const writerFor = (column: Column): Writer | undefined => {
  if (column.shape) {
    const shape = column.shape as Shape;
    return Object.hasOwn(BY_SHAPE, shape) ? BY_SHAPE[shape] : undefined;
  }
  const found = KEYED.find(([key]) => key.test(column.key));
  return found ? BY_SHAPE[found[1]] : undefined;
};

const unitShapeOf = (column: Column): 'km' | 'kmh' | null => {
  if (column.shape === 'km' || column.shape === 'kmh') return column.shape;
  if (column.shape) return null;
  if (/Kmh$/.test(column.key)) return 'kmh';
  if (/Km$/.test(column.key)) return 'km';
  return null;
};

/** Whether a distance or speed column was converted into the reader's unit. */
export function columnConverted(column: ReportResult['columns'][number] | undefined): boolean {
  const shape = column ? unitShapeOf(column) : null;
  const measurement = currentMeasurement();
  if (shape === 'km') return measurement.distance !== 'km';
  if (shape === 'kmh') return measurement.speed !== 'kmh';
  return false;
}

/** A numeric cell of a report answer in the reader's units, for charts before scales and ticks. */
export function inUserUnits(result: ReportResult): ReportResult {
  const measurement = currentMeasurement();
  const shapes = new Map(
    result.columns.flatMap((column) => {
      const shape = unitShapeOf(column);
      return shape ? [[column.key, shape] as const] : [];
    }),
  );
  if (shapes.size === 0) return result;
  const convert = (row: Record<string, string | number>) =>
    Object.fromEntries(
      Object.entries(row).map(([key, cell]) => {
        const shape = shapes.get(key);
        if (shape === undefined || typeof cell !== 'number') return [key, cell];
        if (shape === 'km')
          return [key, roundConverted(showDistance(cell), measurement.distance !== 'km')];
        return [key, roundConverted(showSpeed(cell), measurement.speed !== 'kmh')];
      }),
    );
  return {
    ...result,
    rows: result.rows.map(convert),
    ...(result.totals ? { totals: convert(result.totals) } : {}),
  };
}

/// A figure's instant is written here; a table's is written where it is drawn, so it sorts as time.
const moment = (cell: string) => {
  const when = stampMs(cell);
  return when === null ? cell : at(iso(when));
};

/** The widget with its numeric cells written as text, and a figure's instants on the reader's clock. */
export function readable(ran: RanWidget): RanWidget {
  const answer = ran.answer;
  if (!answer) return ran;
  if (ran.view.kind !== 'number' && ran.view.kind !== 'table')
    return { ...ran, answer: inUserUnits(answer) };
  const writers = Object.fromEntries(
    answer.columns.flatMap((column) => {
      const write = writerFor(column);
      return write ? [[column.key, write] as const] : [];
    }),
  );
  const stamps = new Set(
    ran.view.kind === 'number'
      ? answer.columns.flatMap((column) => (column.shape === 'stamp' ? [column.key] : []))
      : [],
  );
  if (Object.keys(writers).length === 0 && stamps.size === 0) return ran;
  const shown = (row: Record<string, string | number>) =>
    Object.fromEntries(
      Object.entries(row).map(([key, cell]) => {
        if (typeof cell === 'number') return [key, writers[key]?.(cell) ?? cell];
        return [key, stamps.has(key) ? moment(cell) : cell];
      }),
    );
  return {
    ...ran,
    answer: {
      ...answer,
      rows: answer.rows.map(shown),
      ...(answer.totals ? { totals: shown(answer.totals) } : {}),
    },
  };
}
