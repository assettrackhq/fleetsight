import { useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';

/**
 * Filters that live in the address bar, so a filtered view can be linked and survives a reload.
 * Changing a filter drops `page`: the old page number means nothing in a different result set.
 */
export function useUrlFilters() {
  const [params, setParams] = useSearchParams();

  /** Several filters at once, such as both ends of a date span, in one history entry. */
  const setMany = useCallback(
    (patch: Record<string, string | null>) => {
      const next = new URLSearchParams(params);
      for (const [key, value] of Object.entries(patch)) {
        if (value) next.set(key, value);
        else next.delete(key);
      }
      if (!('page' in patch)) next.delete('page');
      setParams(next, { replace: true });
    },
    [params, setParams],
  );
  const set = useCallback(
    (key: string, value: string | null) => setMany({ [key]: value }),
    [setMany],
  );

  const page = Number(params.get('page') ?? '1');
  return { params, set, setMany, page, setPage: (n: number) => set('page', String(n)) };
}
