// CSV both ways: a file written out of what the page already holds, so it costs no request, and
// the cells of a file or a spreadsheet paste a person hands the console.

export type Cell = string | number;

export function save(text: string, filename: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

/**
 * A spreadsheet reads a cell that opens with one of these as a formula, so a camera name typed as
 * `=HYPERLINK(...)` would run in the reader's Excel. An apostrophe in front makes it text again;
 * a number keeps its own minus sign, since that is not a formula to any reader.
 */
const inert = (s: string): string =>
  /^[=+\-@\t\r]/.test(s) && !(s.startsWith('-') && Number.isFinite(Number(s))) ? `'${s}` : s;

const quote = (cell: Cell) => `"${inert(String(cell)).replaceAll('"', '""')}"`;

/** Lines of cells as CSV, every cell quoted. */
export const toCsv = (lines: Cell[][]) => lines.map((line) => line.map(quote).join(',')).join('\n');

/// The delimiter is the one the header line uses most: a paste from a spreadsheet is tabs, a CSV
/// saved by Excel in most of Europe is semicolons.
export function delimiterOf(head: string): string {
  const counts = new Map([
    ['\t', 0],
    [';', 0],
    [',', 0],
  ]);
  let quoted = false;
  for (let i = 0; i < head.length; i++) {
    const ch = head[i];
    if (ch === '"') {
      if (quoted && head[i + 1] === '"') i++;
      else quoted = !quoted;
    } else if (!quoted && ch !== undefined && counts.has(ch)) {
      counts.set(ch, (counts.get(ch) ?? 0) + 1);
    }
  }
  return ['\t', ';', ','].reduce((best, d) =>
    (counts.get(d) ?? 0) > (counts.get(best) ?? 0) ? d : best,
  );
}

/// RFC 4180 quoting: a quoted cell may hold the delimiter, line breaks and doubled quotes.
export function cells(text: string): string[][] {
  const body = text.replace(/^﻿/, '');
  const delimiter = delimiterOf(body.split(/\r?\n/, 1)[0] ?? '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (quoted) {
      if (ch === '"' && body[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === delimiter) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && body[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) rows.push([...row, cell]);
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}
