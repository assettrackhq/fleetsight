// A sensor's tables as the panel edits them, a row of text per point or interval, and as the wire
// carries them. Only a whole row is sent: a row being typed stays on screen until it is one.

import type { CalibrationPoint, SensorInterval, SensorTone } from '@fleetsight-core/contract';
import { cells, delimiterOf } from '@/lib/csv';

export type PointRow = { x: string; y: string };
export type IntervalRow = { from: string; to: string; word: string; tone: SensorTone };

/**
 * A number, or null for an empty or unreadable cell. A comma is a decimal point unless `comma` is
 * false, for a paste whose cells the comma splits.
 */
export function numberOf(text: string, comma = true): number | null {
  const t = comma ? text.trim().replace(',', '.') : text.trim();
  const n = Number(t);
  return t && Number.isFinite(n) ? n : null;
}

/** A value as typed; text that is not a number, empty included, keeps the saved one. */
export const typedOr = (text: string, saved: number) => numberOf(text) ?? saved;

/** A bound as typed: empty is none, and text that is not a number keeps the saved bound. */
export const boundOf = (text: string, saved: number | null) =>
  text.trim() ? (numberOf(text) ?? saved) : null;

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** The rows to show once the saved value changes: kept while they say the same, else rebuilt. */
export const rowsAfter = <T, R>(
  rows: R[],
  saved: T[],
  toRow: (t: T) => R,
  wire: (r: R[]) => T[],
) => (same(wire(rows), saved) ? rows : saved.map(toRow));

/** What the rows send, or null when it is what is saved. */
export function sendOf<T, R>(rows: R[], saved: T[], wire: (r: R[]) => T[]): T[] | null {
  const next = wire(rows);
  return same(next, saved) ? null : next;
}

export const pointRow = (p: CalibrationPoint): PointRow => ({ x: String(p.x), y: String(p.y) });

export function pointsOf(rows: PointRow[]): CalibrationPoint[] {
  return rows.flatMap((r) => {
    const x = numberOf(r.x);
    const y = numberOf(r.y);
    return x === null || y === null ? [] : [{ x, y }];
  });
}

export const intervalRow = (i: SensorInterval): IntervalRow => ({
  from: i.from === null ? '' : String(i.from),
  to: i.to === null ? '' : String(i.to),
  word: i.word,
  tone: i.tone,
});

/** An empty end is open; whether from is under to is the server's to say. */
export function intervalsOf(rows: IntervalRow[]): SensorInterval[] {
  return rows.flatMap((r) => {
    const word = r.word.trim();
    return word ? [{ from: numberOf(r.from), to: numberOf(r.to), word, tone: r.tone }] : [];
  });
}

/**
 * Points pasted as two columns, a first line that is not two numbers taken for a header; or the
 * line of the paste that is not two numbers. Null leaves the paste to the
 * field: text with no line break or tab is one cell, and a header alone holds no points.
 */
export function pastedPoints(
  text: string,
): { points: CalibrationPoint[] } | { line: number } | null {
  if (!/[\n\r\t]/.test(text)) return null;
  const delimiter = delimiterOf(text.split(/\r?\n/, 1)[0] ?? '');
  const pair = (row: string[]) => {
    const [x, y] = row.map((c) => numberOf(c, delimiter !== ','));
    return row.length >= 2 && x != null && y != null ? { x, y } : null;
  };
  const rows = cells(text);
  // cells() leaves blank lines out; the receipt names the line as pasted.
  // shortcut: a quoted cell holding a line break shifts the count; points never hold one.
  const filled = text
    .split(/\r\n|\n|\r/)
    .flatMap((line, at) =>
      line.split(delimiter).some((c) => c.replace(/"/g, '').trim()) ? [at + 1] : [],
    );
  const start = rows[0] && pair(rows[0]) ? 0 : 1;
  const points: CalibrationPoint[] = [];
  for (let i = start; i < rows.length; i++) {
    const point = pair(rows[i] ?? []);
    if (!point) return { line: filled[i] ?? i + 1 };
    points.push(point);
  }
  return points.length ? { points } : null;
}
