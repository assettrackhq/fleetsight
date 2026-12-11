// A list read a page at a time: page one replaces what is held, a later page is appended without
// the rows a poll has already delivered, and a new filter starts from nothing.
import { useEffect, useState } from 'react';

export function useAppended<T>(
  answer: { page: number; total: number } | null,
  rows: T[] | undefined,
  keyOf: (row: T) => string,
  filter: string,
) {
  const [held, setHeld] = useState<T[]>([]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the filter is what clears the list
  useEffect(() => setHeld([]), [filter]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new answer brings new rows with it
  useEffect(() => {
    if (!answer || !rows) return;
    setHeld((was) => {
      if (answer.page <= 1) return rows;
      const known = new Set(was.map(keyOf));
      return [...was, ...rows.filter((row) => !known.has(keyOf(row)))];
    });
  }, [answer]);

  return { rows: held, more: answer !== null && held.length < answer.total };
}
