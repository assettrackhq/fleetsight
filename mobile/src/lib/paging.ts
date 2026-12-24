// The rules of a list read a page at a time, apart from the hooks that hold its state.

export interface Paging {
  page: number;
  total: number;
}

/** Page one replaces what is held; a later page adds the rows a poll has not already delivered. */
export function appended<T>(held: T[], page: number, rows: T[], keyOf: (row: T) => string): T[] {
  if (page <= 1) return rows;
  const known = new Set(held.map(keyOf));
  return [...held, ...rows.filter((row) => !known.has(keyOf(row)))];
}

export const hasMore = (answer: Paging | null, held: number): boolean =>
  answer !== null && held < answer.total;

/**
 * Only once the page asked for has landed: the list can report its end again before that, and a
 * second step would skip a page. `landed` is null while a read is pending.
 */
export const mayAdvance = (landed: Paging | null, asked: number): boolean => landed?.page === asked;
