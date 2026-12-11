// A page's own view, kept in this browser: whatever filters and layout someone last chose come
// back on an address that names none of them. A link that does name them still wins.
import { useEffect } from 'react';
import { readLocal, writeLocal } from './persist';
import { useUrlFilters } from './useUrlFilters';

export function useSavedView(name: string, keys: string[]) {
  const { params, setMany } = useUrlFilters();
  const store = `fs-view:${name}`;
  const now = keys
    .filter((k) => params.get(k))
    .map((k) => `${k}=${encodeURIComponent(params.get(k) ?? '')}`)
    .join('&');
  // biome-ignore lint/correctness/useExhaustiveDependencies: only on arrival
  useEffect(() => {
    const saved = new URLSearchParams(readLocal(store, ''));
    if (now === '' && saved.size > 0)
      setMany(Object.fromEntries(keys.map((k) => [k, saved.get(k)])));
  }, []);
  // Every change is the view from now on: there is nothing to save by hand.
  useEffect(() => writeLocal(store, now), [store, now]);
}
