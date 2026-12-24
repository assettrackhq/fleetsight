import { bad, type SpecBad } from '../refusal.js';
import type { Metric, ReportSpec, Source } from '../spec.js';
import { asObject } from './pure.js';

type TotalsLine = (source: Source, columns: string[], metrics: Metric[]) => ReportSpec['totals'];

type Bad = SpecBad;
const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((key): key is string => typeof key === 'string') : [];

/// A totals line names the column its label sits in and the columns to add up, so both are held
/// to the answer's own columns: a total of something the table does not show is a number from
/// nowhere.
export function totalsIn(
  value: unknown,
  source: Source,
  columns: string[],
  metrics: Metric[],
  totalsLine: TotalsLine,
): { totals: ReportSpec['totals'] } | Bad {
  if (value === true) return { totals: totalsLine(source, columns, metrics) };
  if (value === undefined || value === false) return { totals: undefined };
  const line = asObject(value);
  const on = typeof line.on === 'string' ? line.on : '';
  if (!columns.includes(on)) {
    return bad(
      `totals.on must be a column: ${on || '(none)'}`,
      ['totals', 'on'],
      'a column this answer carries',
    );
  }
  const rawOf = Array.isArray(line.of) ? line.of : [];
  const of = strings(line.of);
  const stray = rawOf.findIndex(
    (key): key is string => typeof key === 'string' && !columns.includes(key),
  );
  if (stray !== -1)
    return bad(
      `totals.of: no such column: ${rawOf[stray]}`,
      ['totals', 'of', stray],
      'columns this answer carries',
    );
  return { totals: { on, label: typeof line.label === 'string' ? line.label : 'Total', of } };
}
