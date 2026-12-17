import { useCallback, useEffect, useRef, useState } from 'react';
import { api, first } from './client';
import { pollWhileVisible } from './poll';
import { useShout } from './stream';

type Paged<T> = { total: number } & Record<string, unknown> & { [k: string]: T[] | number };

/// The first page each list last showed, so a screen opened again draws its rows at once while
/// page one is asked for again. Only page one: the refresh replaces what is drawn with page one,
/// and a list kept longer would shrink under the reader.
const kept = new Map<string, { page: unknown[]; total: number }>();
const KEPT = 32;

function keep(path: string, page: unknown[], total: number) {
  kept.delete(path);
  kept.set(path, { page, total });
  const oldest = kept.keys().next().value;
  if (kept.size > KEPT && oldest !== undefined) kept.delete(oldest);
}

/**
 * A list that grows as it is scrolled: page after page of `path` (which must not carry `page`),
 * kept in order. `reload` fetches every page already shown again, so a change made in a pane
 * shows without losing the scroll. A new `path` (a filter changed) starts over at page one, and
 * keeps the rows it has until the new page one answers: a list that empties itself first blinks,
 * and the rows it drew are the right ones a moment longer either way.
 */
export function useInfinite<T>(
  path: string | null,
  key: string,
  every?: number,
  on?: 'events' | 'units',
): {
  items: T[] | null;
  total: number;
  error: string | null;
  more: () => void;
  reload: () => void;
} {
  const cached = path === null ? undefined : kept.get(path);
  const [pages, setPages] = useState<T[][]>(cached ? [cached.page as T[]] : []);
  const [total, setTotal] = useState(cached?.total ?? 0);
  const [error, setError] = useState<string | null>(null);
  const [count, setCount] = useState(1);
  const [tick, setTick] = useState(0);
  const busy = useRef(false);

  /// What the pages on screen answer to. The fetch below reads it to tell the two reasons it runs
  /// apart: one more page asked for, which is appended, against a filter or a reload, which
  /// replaces every page shown. Appending is the point — refetching page one to draw a second page
  /// re-renders every row that was already there.
  const shown = useRef({ path, tick, count: 0 });

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new path starts over
  useEffect(() => {
    setCount(1);
    setError(null);
  }, [path]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: tick is the reload trigger
  useEffect(() => {
    if (path === null) return;
    const was = shown.current;
    // The count resets a render later than the path, so this pass would ask the new filter for the
    // pages the previous one had grown to. Reset it and let the next pass ask for page one.
    if (was.path !== path && count !== 1) {
      setCount(1);
      return;
    }
    const grew = was.path === path && was.tick === tick && count > was.count;
    const from = grew ? was.count + 1 : 1;
    let live = true;
    busy.current = true;
    const sep = path.includes('?') ? '&' : '?';
    const loading = Promise.all(
      Array.from({ length: count - from + 1 }, (_, i) =>
        api.get<Paged<T>>(`${path}${sep}page=${from + i}`),
      ),
    );
    if (was.count === 0 && !kept.has(path)) first(loading);
    loading.then(
      (got) => {
        if (!live) return;
        const fetched = got.map((p) => (p[key] as T[]) ?? []);
        if (from === 1) keep(path, fetched[0] ?? [], got[0]?.total ?? 0);
        setPages((before) => (grew ? [...before.slice(0, from - 1), ...fetched] : fetched));
        setTotal(got[0]?.total ?? 0);
        setError(null);
        shown.current = { path, tick, count };
        busy.current = false;
      },
      (failed: Error) => {
        if (!live) return;
        busy.current = false;
        // Rows of another path must not stand under this one's error.
        if (was.path !== path) {
          setPages([]);
          setTotal(0);
        }
        setError(failed.message);
      },
    );
    return () => {
      live = false;
    };
  }, [path, count, tick]);

  const bump = useCallback(() => setTick((n) => n + 1), []);
  useShout(path === null ? null : (on ?? null), bump);

  useEffect(() => {
    if (!every || path === null) return;
    return pollWhileVisible(every, () => setTick((n) => n + 1));
  }, [every, path]);

  const items = path === null || pages.length === 0 ? null : pages.flat();
  const more = useCallback(() => {
    if (!busy.current && items && items.length < total) setCount((n) => n + 1);
  }, [items, total]);
  return { items, total, error, more, reload: () => setTick((n) => n + 1) };
}

/** Asks for more when it scrolls into sight. Key it by the count shown, so a page that left it
 * still in sight asks again. */
export function LoadMore({ onMore, done }: { onMore: () => void; done: boolean }) {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = el.current;
    if (!node || done) return;
    const seen = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) onMore();
      },
      { rootMargin: '400px' },
    );
    seen.observe(node);
    return () => seen.disconnect();
  }, [onMore, done]);
  return <div ref={el} className="h-px" aria-hidden />;
}
