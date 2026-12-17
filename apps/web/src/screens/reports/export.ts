// A run's answer written out where it already is: the page has the numbers, so a file costs no request.
import type { ReportResult } from '@/api';
import { save, toCsv } from '@/lib/csv';
import { heading } from './cells';

const linesOf = (result: ReportResult): ReportResult['rows'] => {
  const totals = result.totals;
  if (!totals || !result.columns.some((c) => Object.hasOwn(totals, c.key))) return result.rows;
  return [...result.rows, totals];
};

export function csv(result: ReportResult, name: string) {
  const lines = [
    result.columns.map((c) => heading(c, true)),
    ...linesOf(result).map((row) => result.columns.map((c) => row[c.key] ?? '')),
  ];
  save(toCsv(lines), `${name}.csv`, 'text/csv');
}

export function markdown(result: ReportResult, name: string) {
  const cell = (value: string | number | undefined) =>
    String(value ?? '')
      .replaceAll('\\', '\\\\')
      .replaceAll('|', '\\|')
      .replaceAll(/\r\n|\r|\n/g, ' ');
  const lines = [
    `| ${result.columns.map((c) => cell(heading(c, true))).join(' | ')} |`,
    `| ${result.columns.map((c) => (c.align === 'right' ? '---:' : '---')).join(' | ')} |`,
    ...linesOf(result).map(
      (row) => `| ${result.columns.map((c) => cell(row[c.key])).join(' | ')} |`,
    ),
  ];
  save(`# ${name}\n\n${lines.join('\n')}\n`, `${name}.md`, 'text/markdown');
}
