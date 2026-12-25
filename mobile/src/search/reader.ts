// Each group owns its cancellation and page sequence, so one failure cannot clear another.
import { ApiError } from '@/api/client';
import type { DriverRow, EventCard, MediaItem, SavedReport, Unit } from '@/api/schema';

export const SEARCH_GROUPS = ['units', 'events', 'media', 'drivers', 'reports'] as const;
export type SearchGroup = (typeof SEARCH_GROUPS)[number];
export type SearchHits = {
  units: Unit[];
  events: EventCard[];
  media: MediaItem[];
  drivers: DriverRow[];
  reports: SavedReport[];
};
export type Hit<K extends SearchGroup> = SearchHits[K][number];
export type SearchBatch<K extends SearchGroup> = { rows: Hit<K>[]; more: boolean };
export type FetchHit = <K extends SearchGroup>(
  group: K,
  query: string,
  signal: AbortSignal,
  page: number,
) => Promise<SearchBatch<K>>;
export type GroupState<K extends SearchGroup = SearchGroup> = {
  rows: Hit<K>[];
  busy: boolean;
  error: string | null;
  answered: boolean;
  more: boolean;
};
export type SearchState = { [K in SearchGroup]: GroupState<K> };
const idle = <K extends SearchGroup>(): GroupState<K> => ({
  rows: [],
  busy: false,
  error: null,
  answered: false,
  more: false,
});
export const searchIdle = (): SearchState => ({
  units: idle(),
  events: idle(),
  media: idle(),
  drivers: idle(),
  reports: idle(),
});

/** Even a hypothetical driver-only shortcut cannot suggest a record the viewer cannot read. */
export const activeGroups = (only: SearchGroup | undefined, drivers: boolean): SearchGroup[] =>
  only
    ? only !== 'drivers' || drivers
      ? [only]
      : []
    : SEARCH_GROUPS.filter((group) => group !== 'drivers' || drivers);

export function searchReader(
  fetchHit: FetchHit,
  changed: (state: SearchState) => void,
  failed: (reason: unknown) => string,
  lost: (reason: unknown) => void,
) {
  const state = searchIdle();
  const turns = Object.fromEntries(SEARCH_GROUPS.map((group) => [group, 0])) as Record<
    SearchGroup,
    number
  >;
  const pages = { ...turns };
  const attempts = { ...turns };
  const requests = new Map<SearchGroup, AbortController>();
  let needle = '';
  let empty = searchIdle();
  const publish = (group: SearchGroup, next: Partial<GroupState>) => {
    Object.assign(state[group], next);
    changed({ ...state });
  };
  const run = async (group: SearchGroup, query: string, page: number) => {
    requests.get(group)?.abort();
    const request = new AbortController();
    requests.set(group, request);
    attempts[group] = page;
    const turn = ++turns[group];
    publish(group, { busy: true, error: null });
    try {
      const answer = await fetchHit(group, query, request.signal, page);
      if (request.signal.aborted || turns[group] !== turn) return;
      const previous = page === 1 ? [] : state[group].rows;
      const known = new Set(previous.map((hit) => hitId(group, hit)));
      const rows = [...previous];
      for (const hit of answer.rows as Hit<SearchGroup>[]) {
        const id = hitId(group, hit);
        if (known.has(id)) throw new Error('Overlapping search pages');
        known.add(id);
        rows.push(hit);
      }
      pages[group] = page;
      publish(group, { rows, answered: true, more: answer.more });
    } catch (reason) {
      if (request.signal.aborted || turns[group] !== turn) return;
      if (reason instanceof ApiError && reason.status === 401) lost(reason);
      publish(group, { error: failed(reason), answered: true });
    } finally {
      if (turns[group] === turn) {
        requests.delete(group);
        publish(group, { busy: false });
      }
    }
  };
  return {
    search(query: string, groups: readonly SearchGroup[] = SEARCH_GROUPS) {
      needle = query.trim();
      empty = searchIdle();
      for (const group of SEARCH_GROUPS) {
        turns[group]++;
        requests.get(group)?.abort();
        requests.delete(group);
        pages[group] = 1;
        attempts[group] = 1;
        publish(group, { ...empty[group] });
        if (needle && groups.includes(group)) void run(group, needle, 1);
      }
    },
    retry(group: SearchGroup) {
      if (needle && !state[group].busy) void run(group, needle, attempts[group] || 1);
    },
    more(group: SearchGroup) {
      if (needle && state[group].more && !state[group].busy) {
        void run(group, needle, pages[group] + 1);
      }
    },
    cancel() {
      for (const group of SEARCH_GROUPS) {
        turns[group]++;
        if (requests.has(group)) publish(group, { busy: false });
        requests.get(group)?.abort();
        requests.delete(group);
      }
    },
  };
}

export const localMatches = (query: string, ...fields: (string | null)[]) => {
  const needle = query.toLocaleLowerCase();
  return fields.some((field) => field?.toLocaleLowerCase().includes(needle) ?? false);
};
export function hitId<K extends SearchGroup>(group: K, hit: Hit<K>): string {
  switch (group) {
    case 'units':
      return (hit as Hit<'units'>).id;
    case 'events':
      return (hit as Hit<'events'>).event.id;
    case 'media':
      return (hit as Hit<'media'>).id;
    case 'drivers':
      return (hit as Hit<'drivers'>).driver.id;
    case 'reports':
      return (hit as Hit<'reports'>).id;
  }
}
