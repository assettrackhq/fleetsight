// A figure or a table is read as text, so a count of minutes or kilometres is written the way the
// rest of the console writes it. Charts are not given these: they read the same cells as numbers.

import type { RanWidget } from '@/api';
import { MINUTE_MS } from '@/domain/time';
import { dist, hours, span, speed } from '@/format';

/// A column's key names what it counts, and the engine answers every one of them as a bare number.
const FORMAT: [RegExp, (n: number) => string][] = [
  [/Min$/, (n) => span(n * MINUTE_MS)],
  [/Kmh$/, speed],
  [/Km$/, dist],
  [/Hours$/, hours],
];

/** The widget with its numeric cells written as text; a cell that is already text stays as it is. */
export function readable(ran: RanWidget): RanWidget {
  const answer = ran.answer;
  if (!answer || (ran.view.kind !== 'number' && ran.view.kind !== 'table')) return ran;
  const writers = Object.fromEntries(
    answer.columns.flatMap((column) => {
      const found = FORMAT.find(([key]) => key.test(column.key));
      return found ? [[column.key, found[1]] as const] : [];
    }),
  );
  if (Object.keys(writers).length === 0) return ran;
  const shown = (row: Record<string, string | number>) =>
    Object.fromEntries(
      Object.entries(row).map(([key, cell]) => [
        key,
        typeof cell === 'number' && writers[key] ? writers[key](cell) : cell,
      ]),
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
