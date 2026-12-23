// A run's answer written out where it already is: the page has the numbers, so a file costs no request.
import type { ReportResult } from '@/api';
import { stampMs } from '@/domain/time';
import { fileStamp } from '@/format';
import { save, toCsv } from '@/lib/csv';
import { fileCell, heading } from './cells';

const linesOf = (result: ReportResult): ReportResult['rows'] => {
  const totals = result.totals;
  if (!totals || !result.columns.some((c) => Object.hasOwn(totals, c.key))) return result.rows;
  return [...result.rows, totals];
};

/// The result's cells in the reader's units, except an instant: a file keeps its sortable shape on
/// the reader's clock.
const filed = (column: ReportResult['columns'][number], value: string | number | undefined) => {
  const when = column.shape === 'stamp' ? stampMs(value) : null;
  return when === null ? fileCell(column, value ?? '') : fileStamp(when);
};

/// The last line of a file that holds somebody else's data, as its licence asks.
const creditLines = (result: ReportResult) =>
  result.credits.map(({ text, source, licence }) => `${text}: ${source} (${licence})`);

export function csv(result: ReportResult, name: string) {
  const lines = [
    result.columns.map((c) => heading(c, true)),
    ...linesOf(result).map((row) => result.columns.map((c) => filed(c, row[c.key]))),
    ...creditLines(result).map((line) => [line]),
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
      (row) => `| ${result.columns.map((c) => cell(filed(c, row[c.key]))).join(' | ')} |`,
    ),
    // Apart from the table by an empty line, or it would be read as one more row of it.
    ...creditLines(result).flatMap((line) => ['', line]),
  ];
  save(`# ${name}\n\n${lines.join('\n')}\n`, `${name}.md`, 'text/markdown');
}
