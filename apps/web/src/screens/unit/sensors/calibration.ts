// A sensor's tables as the panel edits them, a row of text per point or interval, and as the wire
// carries them. Only a whole row is sent: a row being typed stays on screen until it is one, and a
// saved row keeps its saved value where a cell is blank or not a number.

import type { CalibrationPoint, SensorInterval, SensorTone } from '@fleetsight/contract';
import { cells, delimiterOf } from '@/lib/csv';
import { numberOf } from '@/lib/number';

export { boundOf, numberOf } from '@/lib/number';

export type PointRow = { x: string; y: string };
export type IntervalRow = { from: string; to: string; word: string; tone: SensorTone };
/** A row as edited, with the saved item it started from, or null for a newly added row. */
export type RowEntry<T, R> = { row: R; saved: T | null };

/** A value as typed; text that is not a number, empty included, keeps the saved one. */
export const typedOr = (text: string, saved: number) => numberOf(text) ?? saved;

const canonical = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, x]) => [k, canonical(x)]),
    );
  return value;
};

/** Whether two wire values say the same, whatever order a jsonb answer names the keys in. */
export const same = (a: unknown, b: unknown) =>
  JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));

/** The saved value as a key that changes only when what it says changes. */
export const stableKey = (value: unknown) => JSON.stringify(canonical(value));

/** A saved row's blank or unreadable cells take back what is sent for them. */
export const settledEntries = <T, R extends Record<string, string>>(
  entries: RowEntry<T, R>[],
  toRow: (t: T) => R,
  wire: (entries: RowEntry<T, R>[]) => T[],
): RowEntry<T, R>[] =>
  entries.map((entry) => {
    const [sent] = entry.saved ? wire([entry]) : [];
    if (sent === undefined) return entry;
    const back = toRow(sent);
    const row = Object.fromEntries(
      Object.entries(entry.row).map(([key, text]) => {
        const readable = key === 'word' ? text.trim() !== '' : numberOf(text) !== null;
        return [key, readable ? text : back[key]];
      }),
    ) as R;
    return { ...entry, row };
  });

/** The entries to show once the saved value changes, keeping each row and its saved origin in step. */
export const entriesAfter = <T, R>(
  entries: RowEntry<T, R>[],
  saved: T[],
  toRow: (t: T) => R,
  wire: (entries: RowEntry<T, R>[]) => T[],
) => {
  if (!same(wire(entries), saved)) return saved.map((t) => ({ row: toRow(t), saved: t }));
  let at = 0;
  return entries.map((entry) => {
    if (!wire([entry]).length) return entry;
    const t = saved[at];
    at += 1;
    return t === undefined ? entry : { row: entry.row, saved: t };
  });
};

export const pointRow = (p: CalibrationPoint): PointRow => ({ x: String(p.x), y: String(p.y) });

export function pointsWire(entries: RowEntry<CalibrationPoint, PointRow>[]): CalibrationPoint[] {
  return entries.flatMap(({ row, saved }) => {
    const x = numberOf(row.x);
    const y = numberOf(row.y);
    if (saved) return [{ x: x ?? saved.x, y: y ?? saved.y }];
    return x === null || y === null ? [] : [{ x, y }];
  });
}

export const intervalRow = (i: SensorInterval): IntervalRow => ({
  from: i.from === null ? '' : String(i.from),
  to: i.to === null ? '' : String(i.to),
  word: i.word,
  tone: i.tone,
});

// An empty end is open; whether from is under to is the server's to say.
const endpointOf = (
  text: string,
  saved: SensorInterval | null,
  key: 'from' | 'to',
): number | null | 'invalid' => {
  if (!text.trim()) return null;
  const n = numberOf(text);
  if (n !== null) return n;
  return saved ? saved[key] : 'invalid';
};

export function intervalsWire(entries: RowEntry<SensorInterval, IntervalRow>[]): SensorInterval[] {
  return entries.flatMap(({ row, saved }) => {
    const word = row.word.trim() || saved?.word || '';
    if (!word) return [];
    const from = endpointOf(row.from, saved, 'from');
    const to = endpointOf(row.to, saved, 'to');
    if (from === 'invalid' || to === 'invalid') return [];
    return [{ from, to, word, tone: row.tone }];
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
