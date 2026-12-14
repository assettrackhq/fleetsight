// A sensor's tables as the panel edits them, a row of text per point or interval, and as the wire
// carries them. Only a whole row is sent: a row being typed stays on screen until it is one.

import type { CalibrationPoint, SensorInterval, SensorTone } from '@fleetsight-core/contract';
import { cells, delimiterOf } from '@/lib/csv';

export type PointRow = { x: string; y: string };
export type IntervalRow = { from: string; to: string; word: string; tone: SensorTone };

/** A number, or null for an empty or unreadable cell. */
function numberOf(text: string): number | null {
  const t = text.trim();
  const n = Number(t);
  return t && Number.isFinite(n) ? n : null;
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
 * line, counted among the lines with cells, that is not two numbers. Null leaves the paste to the
 * field: text with no line break or tab is one cell, and a header alone holds no points.
 */
export function pastedPoints(
  text: string,
): { points: CalibrationPoint[] } | { line: number } | null {
  if (!/[\n\r\t]/.test(text)) return null;
  // A decimal comma is a decimal point unless the comma is what splits the cells.
  const decimalComma = delimiterOf(text.split(/\r?\n/, 1)[0] ?? '') !== ',';
  const pair = (row: string[]) => {
    const [x, y] = row.map((c) => numberOf(decimalComma ? c.replace(',', '.') : c));
    return row.length >= 2 && x != null && y != null ? { x, y } : null;
  };
  const rows = cells(text);
  const start = rows[0] && pair(rows[0]) ? 0 : 1;
  const points: CalibrationPoint[] = [];
  for (let i = start; i < rows.length; i++) {
    const point = pair(rows[i] ?? []);
    if (!point) return { line: i + 1 };
    points.push(point);
  }
  return points.length ? { points } : null;
}
