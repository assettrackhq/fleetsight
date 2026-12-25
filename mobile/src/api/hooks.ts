// The two things every screen does with the install: read something, and send something.
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { LIMITS } from '@/config/limits';
import { ApiError, call, type Options } from './client';
import { same } from './same';
import type { Answer, Readable, Route, Verb } from './schema';
import { useSession } from './session';

export interface Load<T> {
  data: T | null;
  error: string | null;
  /** The original typed failure for screens that must distinguish refusal from connectivity. */
  cause?: unknown;
  /** True only while there is nothing to show: a poll over an answer already on screen is quiet. */
  loading: boolean;
  /**
   * The answer on screen is for an earlier request: the parameters changed and the new read has
   * not landed. `data` is kept meanwhile, so a screen that must not show it asks for this.
   */
  pending: boolean;
  /** Start generation of the latest completed read when trackLifecycle is enabled; otherwise zero. */
  revision: number;
  /** Synchronous read-start snapshot with trackLifecycle enabled; otherwise zero. */
  generation: () => number;
  reload: () => void;
}

export interface LoadOptions<P extends Readable> extends Options<P, 'get'> {
  /** Milliseconds between polls; left out, the read happens once. A function decides from the answer held. */
  every?: number | ((held: Answer<P, 'get'> | null) => number | undefined);
  /** A read that is not wanted yet, such as one waiting for a day to be picked. */
  skip?: boolean;
  /** Track read starts and completions for acknowledgement ordering; unchanged polls stay render-free. */
  trackLifecycle?: boolean;
  /** A screen that cannot show the previous request's answer asks for a clean key transition. */
  resetOnKeyChange?: boolean;
}

/**
 * A screen behind another screen, and a phone in a pocket, ask the install nothing: a poll that
 * ran regardless spent a radio and a render every fifteen seconds on nobody. Coming back reads
 * once straight away, so what is on screen is never the state the app was put down in.
 */
export function useWatching(): boolean {
  const [focused, setFocused] = useState(true);
  const [awake, setAwake] = useState(() => AppState.currentState !== 'background');

  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );

  useEffect(() => {
    // 'inactive' is a banner being pulled down, not the app being put away: only 'background' is.
    const held = AppState.addEventListener('change', (next) => setAwake(next !== 'background'));
    return () => held.remove();
  }, []);

  return focused && awake;
}

/**
 * A read that keeps its last answer across a reload. The map and the lists are redrawn from
 * whatever is held, so clearing it on every poll would blink the screen fifteen times a minute.
 */
export function useLoad<P extends Readable>(
  path: P,
  options: LoadOptions<P> = {},
): Load<Answer<P, 'get'>> {
  const { base, lost } = useSession();
  const [data, setData] = useState<Answer<P, 'get'> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cause, setCause] = useState<unknown>(null);
  const [turn, setTurn] = useState(0);
  // The request the held answer belongs to, so a screen can tell it from the one now asked for.
  const [answered, setAnswered] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const generation = useRef(0);
  const held = useRef<Answer<P, 'get'> | null>(null);
  const failed = useRef(false);
  // Accepted completion is synchronous too: React's answered state may settle a render later.
  const completed = useRef<string | null>(null);
  const owned = useRef<string | null>(null);
  const { skip } = options;
  const resetOnKeyChange = options.resetOnKeyChange === true;
  const trackLifecycle = options.trackLifecycle === true;
  const every = typeof options.every === 'function' ? options.every(data) : options.every;
  const watching = useWatching();
  // The request is described afresh on every render; only its text decides whether to read again.
  // The description itself is taken from the ref, so a poll does not parse its own key back.
  const shape = JSON.stringify({ params: options.params, query: options.query });
  const key = `${path}|${shape}`;
  const asked = useRef(options);
  asked.current = options;
  held.current = data;

  // biome-ignore lint/correctness/useExhaustiveDependencies: bumping turn is what reload() does
  useEffect(() => {
    // Focus and reload leave the same request's answer alone. An actual key change owns nothing.
    if (resetOnKeyChange && owned.current !== null && owned.current !== key) {
      setData(null);
      setError(null);
      setCause(null);
      failed.current = false;
      completed.current = null;
      owned.current = null;
      setAnswered(null);
    }
    if (skip || !base || !watching) return;
    owned.current = key;
    let inflight: AbortController | null = null;
    // `fresh` is somebody waiting for this landing, such as a pull-to-refresh spinner: its answer
    // replaces the held object even when equal, so the wait has a change to end on.
    const read = async (fresh: boolean) => {
      // A read still out when the next one starts is stale by then: it is cut off, so a slow
      // answer cannot land over a newer one.
      inflight?.abort();
      const mine = new AbortController();
      const begun = trackLifecycle ? ++generation.current : 0;
      inflight = mine;
      try {
        const { params, query } = asked.current;
        const answer = await call(base, 'get', path, { params, query, signal: mine.signal });
        if (mine.signal.aborted) return;
        // An ordinary clean equal poll returns before any state setter only after this key has
        // been answered. A matching recovery success still clears a previous poll failure.
        if (
          !trackLifecycle &&
          !fresh &&
          completed.current === key &&
          !failed.current &&
          same(held.current, answer)
        )
          return;
        failed.current = false;
        // An equal poll answer is the same screen: keeping the held object spares every list and
        // every map marker a redraw fifteen seconds apart.
        setData((was) => (!fresh && same(was, answer) ? was : answer));
        if (trackLifecycle) setRevision(begun);
        setError(null);
        setCause(null);
        owned.current = key;
        completed.current = key;
        setAnswered(key);
      } catch (reason) {
        if (mine.signal.aborted) return;
        if (reason instanceof ApiError && reason.status === 401) return lost();
        failed.current = true;
        setError(reason instanceof Error ? reason.message : String(reason));
        setCause(reason);
        if (trackLifecycle) setRevision(begun);
        owned.current = key;
        completed.current = key;
        setAnswered(key);
      }
    };
    void read(true);
    const timer = every ? setInterval(() => void read(false), every) : null;
    return () => {
      inflight?.abort();
      if (timer) clearInterval(timer);
    };
  }, [base, path, shape, key, every, skip, turn, lost, watching, resetOnKeyChange]);

  return {
    data,
    error,
    cause,
    loading: data === null && error === null && !skip,
    pending: !skip && answered !== key,
    revision,
    generation: useCallback(() => generation.current, []),
    reload: useCallback(() => setTurn((n) => n + 1), []),
  };
}

/** The same read, polled at the install's own interval. */
export const usePoll = <P extends Readable>(
  path: P,
  options: LoadOptions<P> = {},
): Load<Answer<P, 'get'>> => useLoad(path, { every: LIMITS.pollMs, ...options });

export interface Send<P extends Route, M extends Verb<P>> {
  send: (options?: Options<P, M>) => Promise<Answer<P, M> | null>;
  busy: boolean;
  error: string | null;
}

/** A write, with the refusal the server gave kept where the screen can print it. */
export function useSend<P extends Route, M extends Verb<P>>(method: M, path: P): Send<P, M> {
  const { base, lost } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    return () => {
      alive.current = false;
    };
  }, []);

  const run = useCallback(
    async (options: Options<P, M> = {}) => {
      setBusy(true);
      setError(null);
      try {
        return await call(base, method, path, options);
      } catch (reason) {
        if (reason instanceof ApiError && reason.status === 401) lost();
        if (alive.current) setError(reason instanceof Error ? reason.message : String(reason));
        return null;
      } finally {
        if (alive.current) setBusy(false);
      }
    },
    [base, method, path, lost],
  );

  return { send: run, busy, error };
}
