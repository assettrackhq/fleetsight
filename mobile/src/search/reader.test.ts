import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api/client';
import {
  activeGroups,
  type FetchHit,
  type SearchBatch,
  type SearchGroup,
  type SearchState,
  searchIdle,
  searchReader,
} from './reader';

const deferred = <T>() => {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
};
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
const unit = (id: string) => ({ id }) as SearchBatch<'units'>['rows'][number];
const batch = (ids: string[], more = false) => ({ rows: ids.map(unit), more });
const unitFetch = (answers: Array<Promise<SearchBatch<'units'>> | SearchBatch<'units'>>) => {
  const calls: { query: string; signal: AbortSignal; page: number }[] = [];
  const fetch = vi.fn<FetchHit>();
  fetch.mockImplementation(
    async <K extends SearchGroup>(
      group: K,
      query: string,
      signal: AbortSignal,
      page: number,
    ): Promise<SearchBatch<K>> => {
      if (group !== 'units') throw new Error('This fixture only serves units');
      calls.push({ query, signal, page });
      return (await (answers[calls.length - 1] ?? batch([]))) as SearchBatch<K>;
    },
  );
  // Vitest describes the mock's union of observed returns; the fixture still implements the
  // generic call contract by narrowing each group before casting its matching result back to K.
  return { calls, fetch: fetch as FetchHit };
};

describe('grouped search reader', () => {
  it('does nothing for empty input and isolates a failed kind and its retry', async () => {
    const old = deferred<SearchBatch<'units'>>();
    const waiting = {
      units: deferred<SearchBatch<'units'>>(),
      events: deferred<SearchBatch<'events'>>(),
    };
    const unitReplies = [old.promise, waiting.units.promise];
    const calls: { group: SearchGroup; query: string; signal: AbortSignal }[] = [];
    const actual = vi.fn<FetchHit>();
    actual.mockImplementation(
      async <K extends SearchGroup>(
        group: K,
        query: string,
        signal: AbortSignal,
      ): Promise<SearchBatch<K>> => {
        if (group !== 'events' && group !== 'units') return { rows: [], more: false };
        calls.push({ group, query, signal });
        return (
          group === 'units'
            ? unitReplies[calls.filter(({ group: previous }) => previous === 'units').length - 1]
            : waiting.events.promise
        ) as Promise<SearchBatch<K>>;
      },
    );
    let state = searchIdle();
    const lost = vi.fn();
    const reader = searchReader(
      actual as FetchHit,
      (next) => {
        state = next;
      },
      () => 'Unavailable',
      lost,
    );
    reader.search('   ');
    expect(actual).not.toHaveBeenCalled();
    reader.search(' old ', ['units']);
    reader.search(' van ', ['units', 'events']);
    expect(calls[0]?.signal.aborted).toBe(true);
    expect(calls.slice(1).map(({ query }) => query)).toEqual(['van', 'van']);
    old.resolve(batch(['old']));
    waiting.units.resolve(batch(['new']));
    waiting.events.reject(new ApiError(403, 'secret record name'));
    await settle();
    expect(state.units.rows).toEqual([unit('new')]);
    expect(state.events.error).toBe('Unavailable');
    expect(lost).not.toHaveBeenCalled();
    const attempts = calls.length;
    reader.retry('events');
    await settle();
    expect(calls.length).toBe(attempts + 1);
    expect(calls.at(-1)?.group).toBe('events');
    reader.cancel();
  });

  it('cancels and drops late answers, including a 401 from an old session', async () => {
    const pending = deferred<SearchBatch<'units'>>();
    const fixture = unitFetch([pending.promise]);
    let state = searchIdle();
    const changed = vi.fn((next: SearchState) => {
      state = next;
    });
    const lost = vi.fn();
    const reader = searchReader(fixture.fetch, changed, () => 'Unavailable', lost);
    reader.search('old', ['units']);
    reader.cancel();
    expect(fixture.calls[0]?.signal.aborted).toBe(true);
    expect(state.units.busy).toBe(false);
    const published = changed.mock.calls.length;
    pending.reject(new ApiError(401, 'signed out'));
    await settle();
    expect(changed).toHaveBeenCalledTimes(published);
    expect(state.units.rows).toEqual([]);
    expect(lost).not.toHaveBeenCalled();
  });

  it('recovers a cancelled request by retrying the same debounced query', async () => {
    const pending = deferred<SearchBatch<'units'>>();
    const fixture = unitFetch([pending.promise, batch(['van'])]);
    let state = searchIdle();
    const reader = searchReader(
      fixture.fetch,
      (next) => {
        state = next;
      },
      () => 'Unavailable',
      vi.fn(),
    );
    reader.search('van', ['units']);
    reader.cancel();
    expect(state.units.busy).toBe(false);
    reader.retry('units');
    await settle();
    expect(fixture.calls.map(({ query }) => query)).toEqual(['van', 'van']);
    expect(fixture.calls[0]?.signal.aborted).toBe(true);
    expect(state.units.rows).toEqual([unit('van')]);
    expect(state.units.busy).toBe(false);
  });

  it('ends a live session once on a 401, without exposing its error detail', async () => {
    const fixture = unitFetch([Promise.reject(new ApiError(401, 'private cookie'))]);
    const lost = vi.fn();
    let state = searchIdle();
    const reader = searchReader(
      fixture.fetch,
      (next) => {
        state = next;
      },
      () => 'Signed out',
      lost,
    );
    reader.search('van', ['units']);
    await settle();
    expect(lost).toHaveBeenCalledOnce();
    expect(state.units.error).toBe('Signed out');
  });

  it('appends real pages, retains rows on a failed next page and retries that page', async () => {
    const pending = deferred<SearchBatch<'units'>>();
    const fixture = unitFetch([batch(['one'], true), pending.promise, batch(['two'])]);
    let state = searchIdle();
    const failed = vi.fn(() => 'Offline');
    const reader = searchReader(
      fixture.fetch,
      (next) => {
        state = next;
      },
      failed,
      vi.fn(),
    );
    reader.search('van', ['units']);
    await settle();
    reader.more('units');
    expect(fixture.calls.map(({ page }) => page)).toEqual([1, 2]);
    pending.reject(new ApiError(0, 'socket closed'));
    await settle();
    expect(state.units.rows).toEqual([unit('one')]);
    expect(state.units.error).toBe('Offline');
    reader.retry('units');
    await settle();
    expect(fixture.calls.map(({ page }) => page)).toEqual([1, 2, 2]);
    expect(state.units.rows).toEqual([unit('one'), unit('two')]);
    expect(state.units).toMatchObject({ more: false, busy: false, error: null });
    reader.more('units');
    expect(fixture.calls).toHaveLength(3);
    reader.cancel();
  });

  it('deduplicates overlapping pages and continues to unseen rows and the end', async () => {
    const fixture = unitFetch([
      batch(['old', 'one'], true),
      batch(['one', 'two'], true),
      batch(['two', 'three']),
    ]);
    let state = searchIdle();
    const reader = searchReader(
      fixture.fetch,
      (next) => {
        state = next;
      },
      () => 'Try again',
      vi.fn(),
    );
    reader.search('van', ['units']);
    await settle();
    reader.more('units');
    await settle();
    expect(state.units.rows).toEqual([unit('old'), unit('one'), unit('two')]);
    expect(state.units).toMatchObject({ more: true, busy: false, error: null });
    reader.more('units');
    await settle();
    expect(fixture.calls.map(({ page }) => page)).toEqual([1, 2, 3]);
    expect(state.units.rows).toEqual([unit('old'), unit('one'), unit('two'), unit('three')]);
    expect(state.units).toMatchObject({ more: false, busy: false, error: null });
    reader.more('units');
    expect(fixture.calls).toHaveLength(3);
    reader.cancel();
  });

  it('excludes an unpermitted driver group even for a hypothetical direct request', () => {
    expect(activeGroups(undefined, false)).toEqual(['units', 'events', 'media', 'reports']);
    expect(activeGroups(undefined, true)).toContain('drivers');
    expect(activeGroups('drivers', false)).toEqual([]);
  });
});
