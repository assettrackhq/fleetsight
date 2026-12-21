// A list read a page at a time: page one replaces what is held, a later page is appended without
// the rows a poll has already delivered, and a new filter starts from nothing.
import { useCallback, useEffect, useState } from 'react';
import { type Pullable, usePull } from './pull';

interface Paging {
  page: number;
  total: number;
}

export function useAppended<T>(
  answer: Paging | null,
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

/**
 * Which page of a list is asked for. A new `filter` sets it back to one during the render itself,
 * so no request goes out for the old page number under the new filter.
 */
export function usePaging(filter: string) {
  const [at, setAt] = useState({ filter, page: 1 });
  if (at.filter !== filter) setAt({ filter, page: 1 });
  const restart = useCallback(() => setAt((was) => ({ ...was, page: 1 })), []);
  const advance = useCallback(() => setAt((was) => ({ ...was, page: was.page + 1 })), []);
  return { filter, page: at.filter === filter ? at.page : 1, restart, advance };
}

/**
 * A paged list with everything around it: rows appended as pages land, pull to refresh starting
 * over from page one, and `next` for the end of the list. `load` is the read made with the page
 * from `usePaging`; `alsoReload` re-reads whatever else the screen shows beside the list.
 */
export function usePaged<L extends Pullable & { data: Paging | null; pending: boolean }, T>(
  paging: ReturnType<typeof usePaging>,
  load: L,
  rowsOf: (answer: NonNullable<L['data']>) => T[],
  keyOf: (row: T) => string,
  alsoReload?: () => void,
) {
  const data = load.pending ? null : load.data;
  const { rows, more } = useAppended(data, data ? rowsOf(data) : undefined, keyOf, paging.filter);

  // The poll only re-reads the page it is on, so a row that arrived at the top would never show
  // for somebody who had scrolled on: a reload starts over from page one.
  const reload = () => {
    paging.restart();
    load.reload();
    alsoReload?.();
  };
  const { pulling, pull } = usePull({ ...load, reload });

  // Only once the page asked for has landed: the list can report its end again before that, and a
  // second step would skip a page.
  const next = () => {
    if (more && !load.pending && data?.page === paging.page) paging.advance();
  };

  return { rows, more, pulling, pull, reload, next };
}
