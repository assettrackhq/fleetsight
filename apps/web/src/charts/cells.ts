// A figure or a table is read as text, so a count of minutes or kilometres is written the way the
// rest of the console writes it. Charts are not given these: they read the same cells as numbers.

import type { RanWidget, ReportResult } from '@/api';
import { iso, MINUTE_MS, SECOND_MS, stampMs } from '@/domain/time';
import { at, dist, hours, size, span, speed } from '@/format';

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

/// A figure's instant is written here; a table's is written where it is drawn, so it sorts as time.
const moment = (cell: string) => {
  const when = stampMs(cell);
  return when === null ? cell : at(iso(when));
};

/** The widget with its numeric cells written as text, and a figure's instants on the reader's clock. */
export function readable(ran: RanWidget): RanWidget {
  const answer = ran.answer;
  if (!answer || (ran.view.kind !== 'number' && ran.view.kind !== 'table')) return ran;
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
