// A file written out of what the page already holds, so it costs no request.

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
  /^[=+\-@\t\r]/.test(s) && !Number.isFinite(Number(s)) ? `'${s}` : s;

const quote = (cell: Cell) => `"${inert(String(cell)).replaceAll('"', '""')}"`;

/** Lines of cells as CSV, every cell quoted. */
export const toCsv = (lines: Cell[][]) => lines.map((line) => line.map(quote).join(',')).join('\n');
