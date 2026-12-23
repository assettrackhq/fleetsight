// One finished report answer written three ways — the JSON a script reads, the CSV a
// spreadsheet opens, the Markdown a person pastes — so the route and the CLI never drift.
import {
  isMeasuredShape,
  type MeasuredShape,
  type Measurement,
  PLAIN_MEASUREMENT,
  shapeUnit,
  shownShape,
} from '@routly/contract';
import { localAt } from './day.js';
import { type Answer, type Column, type Row, stamp } from './spec.js';

export type Format = 'json' | 'csv' | 'md';

export type { Answer, Column, Row };

export const FORMATS: readonly Format[] = ['json', 'csv', 'md'];

export const MIME: Record<Format, string> = {
  json: 'application/json',
  csv: 'text/csv; charset=utf-8',
  md: 'text/markdown; charset=utf-8',
};

export function render(
  answer: Answer,
  format: Format,
  measurement: Measurement = PLAIN_MEASUREMENT,
  zone = 'UTC',
): string {
  switch (format) {
    case 'json':
      return JSON.stringify(answer, null, 2);
    case 'csv':
      return toCsv(inZone(inUnits(answer, measurement), zone));
    case 'md':
      return toMarkdown(inZone(inUnits(answer, measurement), zone));
  }
}

/// A CSV or Markdown file names the unit in the header and carries the cells in the reader's units;
/// JSON stays the metric answer a script reads.
function inUnits(answer: Answer, measurement: Measurement): Answer {
  const units = new Map<string, MeasuredShape>();
  const columns = answer.columns.map((column): Column => {
    if (!isMeasuredShape(column.shape)) return column;
    units.set(column.key, column.shape);
    return { ...column, label: `${column.label} (${shapeUnit(column.shape, measurement)})` };
  });
  if (units.size === 0) return answer;
  const row = (one: Row): Row =>
    Object.fromEntries(
      Object.entries(one).map(([key, value]) => {
        const unit = units.get(key);
        if (unit === undefined || typeof value !== 'number') return [key, value];
        return [key, shownShape(unit, value, measurement)];
      }),
    );
  return {
    ...answer,
    columns,
    rows: answer.rows.map(row),
    totals: answer.totals === null ? null : row(answer.totals),
  };
}

const STAMP = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})$/;

/// A CSV or Markdown file carries its moments on the clock of `zone`, the one the report's days were
/// cut in, and names it in the heading of every time column. A cell that is a bucket already (a day,
/// an hour, a week) was filed in that zone and stays as it is; JSON keeps its moments in UTC.
function inZone(answer: Answer, zone: string): Answer {
  const times = new Set(
    answer.columns
      .filter((column) => column.shape === 'stamp' || column.key === 'day')
      .map((column) => column.key),
  );
  if (times.size === 0) return answer;
  const local = (value: string | number): string | number => {
    const [, day, clock] = STAMP.exec(String(value)) ?? [];
    if (!day) return value;
    const at = Date.parse(`${day}T${clock}:00.000Z`);
    return stamp(new Date(at + localAt(at, zone).offset));
  };
  return {
    ...answer,
    columns: answer.columns.map((column) =>
      times.has(column.key) ? { ...column, label: `${column.label} (${zone})` } : column,
    ),
    rows: answer.rows.map((row) =>
      Object.fromEntries(
        Object.entries(row).map(([key, value]) => [key, times.has(key) ? local(value) : value]),
      ),
    ),
  };
}

/// The last line of a file whose rows hold somebody else's data, as its licence asks.
const creditLine = ({ text, source, licence }: Answer['credits'][number]): string =>
  `${text}: ${source} (${licence})`;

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
  for (const credit of answer.credits) lines.push(quoted(creditLine(credit)));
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

  /// Apart from the table by an empty line, or it would be read as one more row of it.
  for (const credit of answer.credits) lines.push('', creditLine(credit));
  return lines.join('\n');
}
