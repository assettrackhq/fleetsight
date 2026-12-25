// Who is signed in, and which install they are signed in to. Everything else reads both from here.
import * as Store from 'expo-secure-store';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AppState } from 'react-native';
import { ApiError, call, cancelRequests, holdCookie, receive } from './client';
import { same } from './same';
import type { Me, Measurement } from './schema';

const PLAIN: Measurement = { speed: 'kmh', distance: 'km', volume: 'l', temperature: 'c' };

const INSTALL = 'routly.install';
const COOKIE = 'routly.cookie';
const PENDING = 'routly.signout';
const NAME = 'fs_session';

/**
 * The Keychain copy is the only one: the app's own requests and the video player, which opens its
 * own connection, both send it by hand, and the platform's cookie jar is never used.
 */
const JAR = new RegExp(`${NAME}=([^;,]+)`);

const cookieOf = (answer: Response): string | null => {
  const header = answer.headers.get('set-cookie');
  return header?.match(JAR)?.[1] ?? null;
};

/**
 * The password, the cookie and every clip travel over this address, so anything but TLS is
 * refused outright. A development build may still point at a plain-http install on a desk.
 */
const addressOf = (typed: string): string => {
  const trimmed = typed.trim().replace(/\/+$/, '');
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new ApiError(
      0,
      'That is not an install address. It looks like https://fleet.example.com.',
    );
  }
  if (url.protocol === 'https:') return trimmed;
  if (__DEV__ && url.protocol === 'http:') return trimmed;
  throw new ApiError(
    0,
    'An install address must start with https:// — a password sent over http is readable on the way.',
  );
};

export type Phase = 'starting' | 'out' | 'in';

export interface Session {
  phase: Phase;
  /** The install this phone is pointed at, without a trailing slash. */
  base: string;
  me: Me | null;
  /** The signed-in person's units; the plain metric set when nobody is signed in. */
  measurement: Measurement;
  /** Why the install could not be asked who is signed in: set while `phase` is 'starting'. */
  trouble: string | null;
  /** Asks the install again after `trouble`. */
  retry: () => void;
  /** What the clip player must send, because it opens its own connection. */
  headers: Record<string, string>;
  /** Resolves to 'code' when the account wants its second step, leaving the form standing. */
  signIn: (base: string, email: string, password: string, code?: string) => Promise<'in' | 'code'>;
  signOut: () => Promise<void>;
  /** Folds a change the install has accepted into `me`, so a screen opened later reads it. */
  amend: (change: Partial<Me>) => void;
  /** What a 401 on any later read means: the session ended somewhere else. */
  lost: () => void;
}

const Held = createContext<Session | null>(null);

export const useSession = (): Session => {
  const held = useContext(Held);
  if (!held) throw new Error('useSession outside SessionProvider');
  return held;
};

/**
 * The install URL on its own, for the sign-in form, which needs it before there is a session.
 * A build may name one install; a signed-in one takes it over, which is why the store wins.
 */
export const lastInstall = async (): Promise<string> => {
  const held =
    (await Store.getItemAsync(INSTALL).catch(() => null)) ??
    process.env.EXPO_PUBLIC_ROUTLY_URL ??
    '';
  if (!held) return '';
  try {
    return addressOf(held);
  } catch {
    return '';
  }
};

const cookieHeader = (cookie: string | null): string | null =>
  cookie ? `${NAME}=${cookie}` : null;

/**
 * Ends a session the phone has left. Resolves false when the install could not be reached, so the
 * attempt can be made again; a 401 means the session is already gone.
 */
const revoke = async (at: string, cookie: string): Promise<boolean> => {
  try {
    await call(at, 'post', '/v1/auth/sign-out', {
      cookie: cookieHeader(cookie),
      independent: true,
    });
    return true;
  } catch (reason) {
    return reason instanceof ApiError && reason.status === 401;
  }
};

const retryPending = async (): Promise<void> => {
  const raw = await Store.getItemAsync(PENDING).catch(() => null);
  if (!raw) return;
  try {
    const owed = JSON.parse(raw) as { base: string; cookie: string };
    if (!(await revoke(owed.base, owed.cookie))) return;
  } catch {
    /* unreadable: nothing can be retried from it */
  }
  await Store.deleteItemAsync(PENDING).catch(() => {});
};

export const closeSession = async (
  at: string,
  cookie: string | null,
  forget: () => Promise<void>,
): Promise<void> => {
  // Start the one explicitly cookied, independent write before cancelling the ending session's
  // other requests. Its caller timeout still applies, but the next session does not inherit it.
  const revocation = cookie ? revoke(at, cookie) : null;
  cancelRequests();
  if (revocation !== null && !(await revocation)) {
    await Store.setItemAsync(PENDING, JSON.stringify({ base: at, cookie }), {
      keychainAccessible: Store.WHEN_UNLOCKED,
    }).catch(() => {});
  }
  await forget();
};

export function SessionProvider({ children }: { children: ReactNode }) {
  const [phase, setPhase] = useState<Phase>('starting');
  const [base, setBase] = useState('');
  const [cookie, setCookie] = useState<string | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [trouble, setTrouble] = useState<string | null>(null);
  const [turn, setTurn] = useState(0);
  // A refresh carries the session and amendment it started under; any change drops its answer.
  const sequence = useRef(0);
  const epoch = useRef(0);
  const amended = useRef(0);
  const refreshing = useRef<AbortController | null>(null);

  // Set before state so a request issued in the same commit already carries it.
  const keep = useCallback((fresh: string | null) => {
    holdCookie(cookieHeader(fresh));
    setCookie(fresh);
  }, []);

  // The cookie outlives the process, so a launch asks the install who this is before it asks
  // for a password. Only a 401 means signed out; an install that does not answer leaves the saved
  // session alone.
  // biome-ignore lint/correctness/useExhaustiveDependencies: turn is what retry() bumps
  useEffect(() => {
    let alive = true;
    let outstanding: AbortController | null = null;
    (async () => {
      const mine = new AbortController();
      outstanding = mine;
      await retryPending();
      const saved = await lastInstall();
      const held = await Store.getItemAsync(COOKIE).catch(() => null);
      if (!alive) return;
      setBase(saved);
      keep(held);
      setTrouble(null);
      if (!saved) return setPhase('out');
      try {
        const who = await call(saved, 'get', '/v1/auth/me', { signal: outstanding?.signal });
        if (!alive) return;
        setMe(who);
        setPhase('in');
      } catch (reason) {
        if (!alive) return;
        if (reason instanceof ApiError && reason.status === 401) return setPhase('out');
        setTrouble(reason instanceof Error ? reason.message : String(reason));
      }
    })();
    return () => {
      alive = false;
      outstanding?.abort();
    };
  }, [keep, turn]);

  const retry = useCallback(() => setTurn((n) => n + 1), []);

  const signIn = useCallback(
    async (url: string, email: string, password: string, code?: string) => {
      const at = addressOf(url);
      // A sign-in attempt selects the install and person whose late answers may now arrive.
      const loginSequence = ++sequence.current;
      cancelRequests();
      try {
        const { answer, read } = await receive(
          at,
          'post',
          '/v1/auth/sign-in',
          {
            cookie: null,
            body: { email, password, ...(code ? { code } : {}) },
          },
          async (answer) => {
            if (!answer.ok) {
              const read = (await answer.json().catch(() => ({}))) as { error?: string };
              throw new ApiError(answer.status, read.error ?? 'That did not sign you in.');
            }
            return { answer, read: (await answer.json()) as Me | { twoFactor: true } };
          },
          true,
        );
        if (loginSequence !== sequence.current) return 'code' as const;
        if (!('id' in read)) return 'code' as const;
        const fresh = cookieOf(answer);
        if (!fresh) throw new ApiError(0, 'The install signed you in but sent no session.');
        await Store.setItemAsync(INSTALL, at).catch(() => {});
        if (loginSequence !== sequence.current) return 'code' as const;
        // The cookie is a bearer of the whole session: it stays out of reach while the phone is locked.
        await Store.setItemAsync(COOKIE, fresh, {
          keychainAccessible: Store.WHEN_UNLOCKED,
        }).catch(() => {});
        if (loginSequence !== sequence.current) {
          // This write started before sign-out; it must not survive that sign-out's deletion.
          await Store.deleteItemAsync(COOKIE).catch(() => {});
          return 'code' as const;
        }
        epoch.current += 1;
        refreshing.current?.abort();
        refreshing.current = null;
        setBase(at);
        setMe(read);
        keep(fresh);
        setPhase('in');
        return 'in' as const;
      } catch (reason) {
        if (loginSequence !== sequence.current) return 'code' as const;
        throw reason;
      }
    },
    [keep],
  );
  // This runs synchronously at the start of forget/sign-out, never after a remote round trip.
  const invalidate = useCallback(() => {
    epoch.current += 1;
    sequence.current += 1;
    cancelRequests();
    refreshing.current?.abort();
    refreshing.current = null;
    setMe(null);
    keep(null);
    setPhase('out');
  }, [keep]);
  const forget = useCallback(async () => {
    invalidate();
    await Store.deleteItemAsync(COOKIE).catch(() => {});
  }, [invalidate]);

  const signOut = useCallback(async () => {
    const closing = sequence.current;
    invalidate();
    await closeSession(base, cookie, async () => {
      // A newer sign-in owns its own session; a late revocation may not clear or cancel it again.
      if (closing === sequence.current) await forget();
    });
  }, [base, cookie, forget, invalidate]);

  const amend = useCallback((change: Partial<Me>) => {
    amended.current += 1;
    setMe((held) => (held ? { ...held, ...change } : held));
  }, []);
  const lost = useCallback(() => void forget(), [forget]);

  const reread = useCallback(
    async (at: string) => {
      const origin = epoch.current;
      const version = amended.current;
      const mine = new AbortController();
      refreshing.current = mine;
      try {
        const who = await call(at, 'get', '/v1/auth/me', { signal: mine.signal });
        if (mine.signal.aborted) return;
        setMe((held) => {
          if (epoch.current !== origin || amended.current !== version) return held;
          return held && same(held, who) ? held : who;
        });
      } catch (reason) {
        if (mine.signal.aborted) return;
        if (reason instanceof ApiError && reason.status === 401 && epoch.current === origin) lost();
      } finally {
        if (refreshing.current === mine) refreshing.current = null;
      }
    },
    [lost],
  );

  useEffect(() => {
    if (phase !== 'in' || !base) return;
    let last = AppState.currentState;
    const held = AppState.addEventListener('change', (next) => {
      const returned = last === 'background' && next !== 'background';
      last = next;
      if (returned && !refreshing.current) void reread(base);
    });
    return () => {
      held.remove();
      refreshing.current?.abort();
      refreshing.current = null;
    };
  }, [phase, base, reread]);
  // Held apart from the rest: the player's source is rebuilt when this object changes, and a clip
  // must not restart because `me` was amended.
  const headers = useMemo<Record<string, string>>(() => {
    const held: Record<string, string> = {};
    const header = cookieHeader(cookie);
    if (header) held.Cookie = header;
    return held;
  }, [cookie]);

  const measurement = me?.measurement ?? PLAIN;
  const value = useMemo<Session>(
    () => ({ phase, base, me, measurement, trouble, retry, headers, signIn, signOut, amend, lost }),
    [phase, base, me, measurement, trouble, retry, headers, signIn, signOut, amend, lost],
  );

  return <Held.Provider value={value}>{children}</Held.Provider>;
}
