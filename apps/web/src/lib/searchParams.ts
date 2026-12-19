import { useCallback } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';

type SetSearch = ReturnType<typeof useSearchParams>[1];

/**
 * The router's query parameters with writes that keep `location.state`: a query-string rewrite
 * changes the same screen, so a background the Settings modal holds stays under it.
 */
export function useKeptSearchParams() {
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const set = useCallback<SetSearch>(
    (next, options) => setParams(next, { ...options, state: location.state }),
    [location.state, setParams],
  );
  return [params, set] as const;
}
