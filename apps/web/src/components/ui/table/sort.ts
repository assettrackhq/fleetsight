export type Order = { key: string; dir: 'asc' | 'desc' } | null;

export function compare(a: string | number | null, b: string | number | null) {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b), undefined, { numeric: true });
}

/** The rows by `by`, `dir` first; empty values stay last whichever way the column runs. */
export function sortRows<T>(
  rows: T[],
  by: (row: T) => string | number | null,
  dir: 'asc' | 'desc',
) {
  const sign = dir === 'asc' ? 1 : -1;
  const keyed = rows.map((row) => ({ row, v: by(row) }));
  keyed.sort((a, b) =>
    a.v === null || b.v === null ? compare(a.v, b.v) : sign * compare(a.v, b.v),
  );
  return keyed.map((k) => k.row);
}
