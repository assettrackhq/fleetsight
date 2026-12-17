// One finished report answer written three ways — the JSON a script reads, the CSV a
// spreadsheet opens, the Markdown a person pastes — so the route and the CLI never drift.
import type { Answer, Column, Row } from './spec.js';

export type Format = 'json' | 'csv' | 'md';

export type { Answer, Column, Row };

export const FORMATS: readonly Format[] = ['json', 'csv', 'md'];

export const MIME: Record<Format, string> = {
  json: 'application/json',
  csv: 'text/csv; charset=utf-8',
  md: 'text/markdown; charset=utf-8',
};

export function render(answer: Answer, format: Format): string {
  switch (format) {
    case 'json':
      return JSON.stringify(answer, null, 2);
    case 'csv':
      return toCsv(answer);
    case 'md':
      return toMarkdown(answer);
  }
}

/// A key a row does not carry is an empty cell, never the text "undefined".
function cell(row: Row, key: string): string {
  const value = row[key];
  return value === undefined ? '' : String(value);
}

/**
 * A spreadsheet reads a cell that opens with one of these as a formula, so a camera name typed as
 * `=HYPERLINK(...)` would run in the reader's Excel. An apostrophe in front makes it text again;
 * a number keeps its own minus sign, since that is not a formula to any reader.
 */
const inert = (s: string): string =>
  /^[=+\-@\t\r]/.test(s) && !Number.isFinite(Number(s)) ? `'${s}` : s;

/// RFC 4180 quotes a cell only for these four characters, and doubles the quotes inside it.
function quoted(raw: string): string {
  const value = inert(raw);
  return /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

/// Totals earn a line only when a column actually names one of their keys, so an extra
/// internal counter in the totals object cannot land in a cell nobody labelled.
function totalsOf(answer: Answer): Row | null {
  const totals = answer.totals;
  if (totals === null) return null;
  const named = answer.columns.some((column) => Object.hasOwn(totals, column.key));
  return named ? totals : null;
}

function csvRow(answer: Answer, row: Row): string {
  return answer.columns.map((column) => quoted(cell(row, column.key))).join(',');
}

function toCsv(answer: Answer): string {
  /// The header is the labels, not the keys: this file lands in Excel, where `distanceKm` reads badly.
  const header = answer.columns.map((column) => quoted(column.label)).join(',');
  const lines = [header, ...answer.rows.map((row) => csvRow(answer, row))];
  const totals = totalsOf(answer);
  if (totals !== null) lines.push(csvRow(answer, totals));
  /// RFC 4180 ends every line, the last one included, with CRLF.
  return lines.map((line) => `${line}\r\n`).join('');
}

function mdCell(value: string): string {
  /// A pipe table has no second line to put a newline on, so it becomes a space. A backslash is
  /// escaped first, or one written before a pipe would swallow the escape the pipe needs.
  return value
    .replaceAll('\\', '\\\\')
    .replaceAll('|', '\\|')
    .replaceAll(/\r\n|\r|\n/g, ' ');
}

function mdRow(cells: string[]): string {
  return `| ${cells.join(' | ')} |`;
}

function toMarkdown(answer: Answer): string {
  const header = mdRow(answer.columns.map((column) => mdCell(column.label)));
  const delimiter = mdRow(
    answer.columns.map((column) => (column.align === 'right' ? '---:' : '---')),
  );
  const lines = [header, delimiter];
  for (const row of answer.rows) {
    lines.push(mdRow(answer.columns.map((column) => mdCell(cell(row, column.key)))));
  }

  const totals = totalsOf(answer);
  if (totals !== null) {
    const cells = answer.columns.map((column) => mdCell(cell(totals, column.key)));
    /// The totals line is spelled out in bold so it is not read as one more row of data.
    const first = cells[0] ?? '';
    if (first !== '') cells[0] = `**${first}**`;
    lines.push(mdRow(cells));
  }

  return lines.join('\n');
}
