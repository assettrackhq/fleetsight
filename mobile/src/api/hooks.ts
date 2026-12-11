// The two things every screen does with the install: read something, and send something.
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { LIMITS } from '@/config/limits';
import { ApiError, call, type Options } from './client';
import type { Answer, Readable, Route, Verb } from './schema';
import { useSession } from './session';

export interface Load<T> {
  data: T | null;
  error: string | null;
  /** True only while there is nothing to show: a poll over an answer already on screen is quiet. */
  loading: boolean;
  reload: () => void;
}

export interface LoadOptions<P extends Readable> extends Options<P, 'get'> {
  /** Milliseconds between polls; left out, the read happens once. */
  every?: number;
  /** A read that is not wanted yet, such as one waiting for a day to be picked. */
  skip?: boolean;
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
  const [turn, setTurn] = useState(0);
  const { every, skip } = options;
  const watching = useWatching();
  // The request is described afresh on every render; only its text decides whether to read again.
  // The description itself is taken from the ref, so a poll does not parse its own key back.
  const shape = JSON.stringify({ params: options.params, query: options.query });
  const asked = useRef(options);
  asked.current = options;

  // biome-ignore lint/correctness/useExhaustiveDependencies: bumping turn is what reload() does
  useEffect(() => {
    if (skip || !base || !watching) return;
    let alive = true;
    const read = async () => {
      try {
        const { params, query } = asked.current;
        const answer = await call(base, 'get', path, { params, query });
        if (!alive) return;
        setData(answer);
        setError(null);
      } catch (reason) {
        if (!alive) return;
        if (reason instanceof ApiError && reason.status === 401) return lost();
        setError(reason instanceof Error ? reason.message : String(reason));
      }
    };
    void read();
    if (!every)
      return () => {
        alive = false;
      };
    const timer = setInterval(read, every);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [base, path, shape, every, skip, turn, lost, watching]);

  return {
    data,
    error,
    loading: data === null && error === null && !skip,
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
