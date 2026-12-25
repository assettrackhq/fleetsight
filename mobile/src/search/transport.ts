import type { call } from '@/api/client';
import type { Action } from '@/api/schema';
import { LIMITS } from '@/config/limits';
import { localMatches, type SearchBatch, type SearchGroup } from './reader';

/** A page has a bounded size; a short page or no new rows ends it even if the server's total moves. */
const more = (
  at: number,
  page: number,
  pageSize: number,
  total: number,
  count: number,
): boolean => {
  if (
    at !== page ||
    !Number.isInteger(pageSize) ||
    pageSize < 1 ||
    pageSize > LIMITS.searchPageSize ||
    !Number.isInteger(total) ||
    total < 0 ||
    count > pageSize ||
    count > LIMITS.searchPageSize
  ) {
    throw new Error('Search returned an invalid page');
  }
  return count === pageSize && at * pageSize < total;
};

/** Every collection is a real contract route; the phone has no runtime response schema. */
export function searchTransport(get: typeof call, base: string, can: (action: Action) => boolean) {
  return async <K extends SearchGroup>(
    group: K,
    query: string,
    signal: AbortSignal,
    at = 1,
  ): Promise<SearchBatch<K>> => {
    switch (group) {
      case 'units': {
        const list = await get(base, 'get', '/v1/vehicles', { signal });
        return {
          rows: list.vehicles
            .filter((unit) => localMatches(query, unit.plate, unit.name, unit.ident))
            .slice(0, LIMITS.localSearchMatches),
          more: false,
        } as SearchBatch<K>;
      }
      case 'reports': {
        const list = await get(base, 'get', '/v1/reports/saved', { signal });
        return {
          rows: list.reports
            .filter((report) => localMatches(query, report.name))
            .slice(0, LIMITS.localSearchMatches),
          more: false,
        } as SearchBatch<K>;
      }
      case 'drivers': {
        if (!can('drivers.read')) return { rows: [], more: false } as SearchBatch<K>;
        const list = await get(base, 'get', '/v1/drivers', {
          query: { q: query, page: String(at), pageSize: String(LIMITS.searchPageSize) },
          signal,
        });
        return {
          rows: list.drivers,
          more: more(at, list.page, list.pageSize, list.total, list.drivers.length),
        } as SearchBatch<K>;
      }
      case 'events': {
        const list = await get(base, 'get', '/v1/events', {
          query: { q: query, page: String(at), pageSize: String(LIMITS.searchPageSize) },
          signal,
        });
        return {
          rows: list.events,
          more: more(at, list.page, list.pageSize, list.total, list.events.length),
        } as SearchBatch<K>;
      }
      case 'media': {
        const list = await get(base, 'get', '/v1/media', {
          query: { q: query, page: String(at), pageSize: String(LIMITS.searchPageSize) },
          signal,
        });
        return {
          rows: list.media,
          more: more(at, list.page, list.pageSize, list.total, list.media.length),
        } as SearchBatch<K>;
      }
    }
  };
}
