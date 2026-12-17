// Reads keyed by their whole path: a new unit or period never draws the previous one's answer,
// while a failed poll of the same path keeps what is on screen under its error.

import { useEffect, useRef, useState } from 'react';
import { allMedia, api, type EventPage, type EventRow, type MediaPage, useShout } from '@/api';
import { pollWhileVisible } from '@/api/poll';

type Answer<T> = { path: string; data: T | null; error: string | null };

/**
 * One request out at a time: a reload asked for meanwhile is made once, after it answers, so polls
 * and shouts faster than a slow answer never keep discarding it.
 */
export function latch(fire: () => void) {
  let out = false;
  let again = false;
  return {
    reload: () => {
      if (out) again = true;
      else fire();
    },
    sent: () => {
      out = true;
      again = false;
    },
    answered: () => {
      out = false;
      if (again) fire();
    },
    /** The path it was out for is gone, and so is what was asked after it. */
    dropped: () => {
      out = false;
    },
  };
}

function useRequest<T>(
  path: string | null,
  run: (path: string) => Promise<T>,
  every?: number,
  on?: 'events' | 'units',
) {
  const runner = useRef(run);
  runner.current = run;
  const [answer, setAnswer] = useState<Answer<T> | null>(null);
  const [tick, setTick] = useState(0);
  const [gate] = useState(() => latch(() => setTick((n) => n + 1)));
  const { reload } = gate;

  // biome-ignore lint/correctness/useExhaustiveDependencies: tick is the reload trigger
  useEffect(() => {
    if (path === null) return;
    let live = true;
    gate.sent();
    runner.current(path).then(
      (data) => {
        if (!live) return;
        setAnswer({ path, data, error: null });
        gate.answered();
      },
      (failed: Error) => {
        if (!live) return;
        setAnswer((before) => ({
          path,
          data: before?.path === path ? before.data : null,
          error: failed.message,
        }));
        gate.answered();
      },
    );
    return () => {
      live = false;
      gate.dropped();
    };
  }, [path, tick, gate]);

  useEffect(() => {
    if (!every || path === null) return;
    return pollWhileVisible(every, reload);
  }, [every, path, reload]);

  useShout(path === null ? null : (on ?? null), reload);

  const current = path !== null && answer?.path === path ? answer : null;
  const data = current?.data ?? null;
  const error = current?.error ?? null;
  return { data, error, loading: path !== null && data === null && error === null, reload };
}

export function useQuery<T>(path: string | null, every?: number, on?: 'events' | 'units') {
  return useRequest<T>(path, (one) => api.get<T>(one), every, on);
}

/** Every event the path matches, newest first; a row that moves between pages is kept once. */
export async function allEvents(
  path: string,
  getPage: (where: string) => Promise<EventPage> = (where) => api.get<EventPage>(where),
): Promise<EventRow[]> {
  const sep = path.includes('?') ? '&' : '?';
  const seen = new Map<string, EventRow>();
  for (let page = 1; ; page += 1) {
    const { events, total } = await getPage(`${path}${sep}page=${page}`);
    for (const row of events) seen.set(row.event.id, row);
    if (events.length === 0 || seen.size >= total || page * events.length >= total) break;
  }
  return [...seen.values()].sort((a, b) => b.event.occurredAt.localeCompare(a.event.occurredAt));
}

export function useAllEvents(path: string | null, every?: number, on?: 'events' | 'units') {
  return useRequest<EventRow[]>(path, (one) => allEvents(one), every, on);
}

/** Every page of a media read, keyed by its whole path like the events. */
export function useAllMedia(path: string | null) {
  return useRequest<MediaPage>(path, (one) => allMedia(one));
}
