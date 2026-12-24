// Every call the console makes: one fetch helper, one load hook, one send hook.
// No data library. The shapes these calls answer with live next door in types.ts.

import { SECOND_MS, TIME_ZONE_HEADER } from '@routly/contract/plain';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { m } from '@/paraglide/messages.js';
import { BROWSER_ZONE } from '@/readerZone';
import { withDeadline } from './deadline';
import { ApiError } from './error';
import { pollWhileVisible } from './poll';
import { say } from './receipt';
import { answersOwn401, sessionLost } from './session';
import { share } from './share';
import { useShout } from './stream';

export { ApiError };

type CallOptions = { signal?: AbortSignal };

async function call<T>(
  path: string,
  init?: RequestInit,
  options?: CallOptions,
  raw = false,
): Promise<T> {
  try {
    return await withDeadline(async (signal) => {
      const res = await fetch(`/v1${path}`, {
        credentials: 'same-origin',
        ...init,
        signal,
        headers: {
          [TIME_ZONE_HEADER]: BROWSER_ZONE,
          ...(init?.body ? { 'content-type': 'application/json' } : {}),
          ...init?.headers,
        },
      });
      if (init?.method && init.method !== 'GET') writeLanded(path);
      if (raw && res.ok) {
        await res.body?.cancel().catch(() => undefined);
        return undefined as T;
      }
      const text = await res.text();
      let body: unknown = null;
      try {
        body = text ? JSON.parse(text) : null;
      } catch {
        // A proxy's error page or a plain-text 404: say the status, not a parser's complaint.
        if (res.ok) throw new ApiError(res.status, m.shell_error_not_json());
      }
      if (!res.ok) {
        const said =
          typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
        const why =
          'error' in said
            ? String(said.error)
            : res.statusText || m.shell_error_http({ status: res.status });
        if (res.status === 401 && !answersOwn401(path)) sessionLost();
        throw new ApiError(
          res.status,
          why,
          typeof said.fault === 'string' ? said.fault : undefined,
        );
      }
      return body as T;
    }, options?.signal);
  } catch (failed) {
    if (failed instanceof ApiError) throw failed;
    // A timeout, a dead network or a cancelled request: the browser's own "Failed to fetch" is
    // not something a person can read.
    throw new Error(m.common_error_unreachable());
  }
}

export const api = {
  get: <T>(path: string, options?: CallOptions) => call<T>(path, undefined, options),
  post: <T>(path: string, body?: unknown) =>
    call<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) }),
  patch: <T>(path: string, body: unknown) =>
    call<T>(path, { method: 'PATCH', body: JSON.stringify(body) }),
  put: <T>(path: string, body: unknown) =>
    call<T>(path, { method: 'PUT', body: JSON.stringify(body) }),
  /** A file as it is, for a route that reads the body as bytes. */
  upload: <T>(path: string, file: Blob) =>
    call<T>(path, {
      method: 'POST',
      body: file,
      headers: { 'content-type': 'application/octet-stream' },
    }),
  /** A route that answers a file, such as a still off a card: resolves once it has answered. */
  file: (path: string, signal?: AbortSignal) => call<void>(path, undefined, { signal }, true),
  del: <T>(path: string, body?: unknown) =>
    call<T>(path, {
      method: 'DELETE',
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
};

/// One entry per path, shared by every component that loads it: the shell, the screen and a panel
/// that all show the fleet send one request between them, and a reload from any of them refreshes
/// all of them. An entry outlives its readers, so a screen opened again draws what it showed last
/// at once and refreshes it behind; the oldest unread entries past KEPT are dropped.
type Entry = {
  data: unknown;
  error: string | null;
  at: number;
  pending: boolean;
  /** A write landed while this read was in flight: its answer may predate the write. */
  stale: boolean;
  readers: number;
  version: number;
  seen: Set<() => void>;
  read?: (path: string) => Promise<unknown>;
};
const entries = new Map<string, Entry>();

/// An answer younger than this is shown to a component mounting now without asking again: a
/// screen's panels mount one after another, a few hundred ms apart, and each would send its own.
const FRESH_MS = 2 * SECOND_MS;

/// How many unread answers stay in memory for a screen opened again.
const KEPT = 64;

/// The first answers a screen is waiting for, the ones it would otherwise draw a skeleton over.
/// `settled()` waits on them, and a refresh of something already shown is not among them.
const firsts = new Set<Promise<unknown>>();

/** Counts `loading` among the first answers a screen waits for before it is shown. */
export function first<T>(loading: Promise<T>): Promise<T> {
  firsts.add(loading);
  const gone = () => firsts.delete(loading);
  loading.then(gone, gone);
  return loading;
}

const tick = () => new Promise<void>((done) => setTimeout(done, 0));

/**
 * Resolves once no first answer is in flight, or after `ms`. A tick is let pass after each wave,
 * because an answer often mounts what asks the next question. Ticks rather than frames: inside a
 * view transition the page does not render, and a frame callback would not run.
 */
export async function settled(ms: number): Promise<void> {
  let out = false;
  const deadline = new Promise<void>((done) =>
    setTimeout(() => {
      out = true;
      done();
    }, ms),
  );
  await tick();
  while (!out && firsts.size > 0) {
    await Promise.race([Promise.allSettled([...firsts]), deadline]);
    await tick();
  }
}

function prune() {
  let over = entries.size - KEPT;
  for (const [path, entry] of entries) {
    if (over <= 0) return;
    if (entry.readers === 0 && !entry.pending) {
      entries.delete(path);
      over -= 1;
    }
  }
}

function entryOf(path: string): Entry {
  let entry = entries.get(path);
  // Map order is the eviction order: the entry asked for last goes to the back.
  if (entry) {
    entries.delete(path);
    entries.set(path, entry);
  } else {
    entry = {
      data: undefined,
      error: null,
      at: 0,
      pending: false,
      stale: false,
      readers: 0,
      version: 0,
      seen: new Set(),
    };
    entries.set(path, entry);
    prune();
  }
  return entry;
}

function changed(entry: Entry) {
  entry.version += 1;
  for (const notify of entry.seen) notify();
}

function fetchInto(path: string, entry: Entry) {
  if (entry.pending) return;
  entry.pending = true;
  if (entry.error !== null) {
    entry.error = null;
    changed(entry);
  }
  const loading = entry.read ? entry.read(path) : api.get<unknown>(path);
  if (entry.data === undefined) first(loading);
  loading
    .then(
      (loaded) => {
        entry.data = share(entry.data, loaded);
        entry.at = Date.now();
      },
      (failed: Error) => {
        entry.error = failed.message;
      },
    )
    .finally(() => {
      entry.pending = false;
      const again = entry.stale;
      entry.stale = false;
      if (again) entry.at = 0;
      changed(entry);
      if (again && entry.readers > 0) fetchInto(path, entry);
    });
}

/// A write may change what any path answers, so after one every answer counts as old: the next
/// mount or poll asks the server rather than show what it said before the write. Signing in or out
/// changes who is asking, and what the last person was shown is not kept for the next one.
function writeLanded(path: string) {
  const someoneElse = path.startsWith('/auth/sign');
  for (const [key, entry] of entries) {
    if (someoneElse && entry.readers === 0 && !entry.pending) entries.delete(key);
    else {
      entry.at = 0;
      if (entry.pending) entry.stale = true;
    }
  }
}

/**
 * Loads a path, and reloads it when `reload()` is called, the path changes, `every` ms pass, or the
 * server says down the stream that `on` happened. A null path loads nothing: a panel that is closed
 * should not ask the server anything.
 *
 * `read` is for an answer that takes more than one request; it must be the same function each time.
 *
 * `every` stays beside `on` on purpose: the stream is one process in one place, and a console that
 * only ever heard about a change over it would show yesterday's fleet behind a proxy that dropped
 * the connection.
 */
export function useLoad<T>(
  path: string | null,
  every?: number,
  on?: 'events' | 'units',
  read?: (path: string) => Promise<T>,
): { data: T | null; error: string | null; loading: boolean; reload: () => void } {
  const subscribe = useCallback(
    (notify: () => void) => {
      if (path === null) return () => {};
      const entry = entryOf(path);
      entry.read = read;
      entry.readers += 1;
      entry.seen.add(notify);
      if (Date.now() - entry.at > FRESH_MS) fetchInto(path, entry);
      return () => {
        entry.seen.delete(notify);
        entry.readers -= 1;
      };
    },
    [path, read],
  );
  useSyncExternalStore(subscribe, () => (path === null ? -1 : (entries.get(path)?.version ?? -1)));

  // A read in flight may have left before whatever asked for the reload, so it is read again.
  const reload = useCallback(() => {
    if (path === null) return;
    const entry = entryOf(path);
    if (entry.pending) entry.stale = true;
    fetchInto(path, entry);
  }, [path]);

  useShout(path === null ? null : (on ?? null), reload);

  // Several components poll the same path on their own clocks; an answer from less than half a
  // period ago serves them all.
  useEffect(() => {
    if (!every || path === null) return;
    return pollWhileVisible(every, () => {
      const entry = entryOf(path);
      if (Date.now() - entry.at > every / 2) fetchInto(path, entry);
    });
  }, [every, path]);

  // A new query on the same resource keeps the last answer on screen until its own lands: the map
  // must not blink. Another resource (another unit's id) starts empty, or it would show the
  // previous one's data under the new address.
  const entry = path === null ? undefined : entries.get(path);
  const shown = useRef<{ resource: string; data: T } | null>(null);
  const resource = path === null ? null : (path.split('?')[0] ?? path);
  if (resource === null) shown.current = null;
  else if (entry && entry.data !== undefined) shown.current = { resource, data: entry.data as T };
  else if (shown.current && shown.current.resource !== resource) shown.current = null;
  const data = shown.current?.data ?? null;
  const error = entry?.error ?? null;
  return { data, error, loading: path !== null && data === null && error === null, reload };
}

/** One in-flight write and its failure; its receipt goes to the bubble. `send` reports a refusal
 *  in the page's error line; `ask` rethrows it for a dialog and leaves the page's error alone. */
export function useSend() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Set on the way in as well as the way out: in development React mounts, unmounts and
  // mounts again, and a flag only ever cleared would leave every later send unable to
  // report it had finished — the button would stay disabled after the first click.
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const ask = useCallback(
    async <T>(run: () => Promise<T>, note?: string, undo?: () => void): Promise<T> => {
      setBusy(true);
      setError(null);
      try {
        const answer = await run();
        if (note) say(note, undo ? { undo } : {});
        return answer;
      } finally {
        if (alive.current) setBusy(false);
      }
    },
    [],
  );
  const send = useCallback(
    async <T>(run: () => Promise<T>, note?: string, undo?: () => void): Promise<T | undefined> => {
      try {
        return await ask(run, note, undo);
      } catch (failed) {
        if (alive.current) setError((failed as Error).message);
        return undefined;
      }
    },
    [ask],
  );
  const clear = useCallback(() => setError(null), []);
  return { send, ask, busy, error, clear };
}
