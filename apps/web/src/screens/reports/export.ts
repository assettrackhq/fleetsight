// A run's answer written out where it already is: the page has the numbers, so a file costs no request.
import type { ReportResult } from '@/api';
import { save, toCsv } from '@/lib/csv';
import { heading } from './cells';

const linesOf = (result: ReportResult) => [
  ...result.rows,
  ...(result.totals ? [result.totals] : []),
];

export function csv(result: ReportResult, name: string) {
  const lines = [
    result.columns.map((c) => heading(c, true)),
    ...linesOf(result).map((row) => result.columns.map((c) => row[c.key] ?? '')),
  ];
  save(toCsv(lines), `${name}.csv`, 'text/csv');
}

export function markdown(result: ReportResult, name: string) {
  const cell = (value: string | number | undefined) => String(value ?? '').replaceAll('|', '\\|');
  const lines = [
    `| ${result.columns.map((c) => cell(heading(c, true))).join(' | ')} |`,
    `| ${result.columns.map((c) => (c.align === 'right' ? '---:' : '---')).join(' | ')} |`,
    ...linesOf(result).map(
      (row) => `| ${result.columns.map((c) => cell(row[c.key])).join(' | ')} |`,
    ),
  ];
  save(`# ${name}\n\n${lines.join('\n')}\n`, `${name}.md`, 'text/markdown');
}
