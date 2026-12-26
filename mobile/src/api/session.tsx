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
import { createAccountDeletion } from './account-deletion';
import { ApiError, call, cancelRequests, holdCookie, receive } from './client';
import { addressOf, cookieOf, lastInstall } from './install';
import { same } from './same';
import type { AccountDeletion, Me, Measurement } from './schema';
import { closeSession, cookieHeader, retryPending } from './sign-out';

const PLAIN: Measurement = { speed: 'kmh', distance: 'km', volume: 'l', temperature: 'c' };

const INSTALL = 'routly.install';
const COOKIE = 'routly.cookie';

export type Phase = 'starting' | 'out' | 'in';

export interface Session {
  phase: Phase;
  /** The install this phone is pointed at, without a trailing slash. */
  base: string;
  me: Me | null;
  measurement: Measurement;
  readerTimezone: string | null;
  organizationTimezone: string;
  cleanupPending: boolean;
  trouble: string | null;
  retry: () => void;
  /** What the clip player must send, because it opens its own connection. */
  headers: Record<string, string>;
  /** Resolves to 'code' when the account wants its second step, leaving the form standing. */
  signIn: (base: string, email: string, password: string, code?: string) => Promise<'in' | 'code'>;
  signOut: () => Promise<void>;
  // Account deletion must remove accepted credentials even when no request remains current.
  deleteAccount: (body: AccountDeletion) => Promise<void>;
  /** After acceptance, even after a restart: no password or code is persisted or requested. */
  retryDeletion: () => Promise<void>;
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

export { lastInstall } from './install';
export { closeSession } from './sign-out';

export function SessionProvider({ children }: { children: ReactNode }) {
  const [phase, setPhase] = useState<Phase>('starting');
  const [base, setBase] = useState('');
  const [cookie, setCookie] = useState<string | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [trouble, setTrouble] = useState<string | null>(null);
  const [turn, setTurn] = useState(0);
  const [cleanupPending, setCleanupPending] = useState(false);
  // A refresh carries the session and amendment it started under; any change drops its answer.
  const sequence = useRef(0);
  const writing = useRef<Promise<void>>(Promise.resolve());
  const epoch = useRef(0);
  const amended = useRef(0);
  const bootEpoch = useRef(0);
  const refreshing = useRef<AbortController | null>(null);

  // Set before state so a request issued in the same commit already carries it.
  const keep = useCallback((fresh: string | null) => {
    holdCookie(cookieHeader(fresh));
    setCookie(fresh);
  }, []);

  // Queue storage commits so late writes cannot overtake another login or deletion.
  const commitStore = useCallback(<T,>(write: () => Promise<T>): Promise<T> => {
    const committed = writing.current.then(write);
    writing.current = committed.then(
      () => undefined,
      () => undefined,
    );
    return committed;
  }, []);

  // Only a 401 signs out; an unreachable install leaves the saved session alone.
  // biome-ignore lint/correctness/useExhaustiveDependencies: turn is what retry() bumps
  useEffect(() => {
    let alive = true;
    let outstanding: AbortController | null = null;
    (async () => {
      const mine = new AbortController();
      outstanding = mine;
      const started = bootEpoch.current;
      try {
        const cleared = await commitStore(retryPending).catch((reason: unknown) => {
          setCleanupPending(true);
          throw reason;
        });
        const saved = await lastInstall();
        if (!alive || started !== bootEpoch.current) return;
        setCleanupPending(false);
        setBase(cleared?.base ?? saved);
        keep(null);
        setTrouble(null);
        if (cleared || !saved) return setPhase('out');
        const held = await Store.getItemAsync(COOKIE);
        if (!alive || started !== bootEpoch.current) return;
        keep(held);
        const who = await call(saved, 'get', '/v1/auth/me', { signal: outstanding?.signal });
        if (!alive || started !== bootEpoch.current) return;
        setMe(who);
        deletionOwner.current = { base: saved, cookie: held, id: who.id };
        setPhase('in');
      } catch (reason) {
        // This flag is synchronous: no state render is needed to supersede a delayed boot.
        if (!alive || started !== bootEpoch.current) return;
        if (reason instanceof ApiError && reason.status === 401) return setPhase('out');
        setPhase('out');
        setTrouble(reason instanceof Error ? reason.message : String(reason));
      }
    })();
    return () => {
      alive = false;
      outstanding?.abort();
    };
  }, [commitStore, keep, turn]);

  const retry = useCallback(() => setTurn((n) => n + 1), []);

  // Runs synchronously so a delayed boot or response cannot overtake a session change.
  const invalidate = useCallback((): number => {
    bootEpoch.current += 1;
    epoch.current += 1;
    cancelRequests();
    refreshing.current?.abort();
    refreshing.current = null;
    setMe(null);
    keep(null);
    setPhase('out');
    return ++sequence.current;
  }, [keep]);
  const forget = useCallback(async () => {
    invalidate();
    await commitStore(() => Store.deleteItemAsync(COOKIE).catch(() => {}));
  }, [commitStore, invalidate]);

  const deletionOwner = useRef({ base, cookie, id: me?.id });
  deletionOwner.current = { base, cookie, id: me?.id };
  const deletion = useMemo(
    () =>
      createAccountDeletion({
        get base() {
          return deletionOwner.current.base;
        },
        get cookie() {
          return deletionOwner.current.cookie;
        },
        get id() {
          return deletionOwner.current.id;
        },
        commit: commitStore,
        invalidate,
        setBase,
        report: setTrouble,
        setPending: setCleanupPending,
      }),
    [commitStore, invalidate],
  );
  const { retryDeletion, deleteAccount } = deletion;

  const signIn = useCallback(
    async (url: string, email: string, password: string, code?: string) => {
      const at = addressOf(url);
      const loginSequence = ++sequence.current;
      cancelRequests();
      bootEpoch.current += 1;
      if (!(await deletion.admit())) {
        throw new ApiError(0, 'Finish the deleted account’s local cleanup before signing in.');
      }
      if (loginSequence !== sequence.current) return 'code' as const;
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
        return commitStore(async () => {
          if (loginSequence !== sequence.current) return 'code' as const;
          await Store.setItemAsync(INSTALL, at).catch(() => {});
          if (loginSequence !== sequence.current) return 'code' as const;
          // Never enter Fleet before the whole-session bearer is unlock-gated and durable.
          await Store.setItemAsync(COOKIE, fresh, {
            keychainAccessible: Store.WHEN_UNLOCKED,
          });
          if (loginSequence !== sequence.current) {
            // A queued obsolete cookie must not survive a newer successful commit.
            await Store.deleteItemAsync(COOKIE).catch(() => {});
            return 'code' as const;
          }
          epoch.current += 1;
          refreshing.current?.abort();
          refreshing.current = null;
          deletionOwner.current = { base: at, cookie: fresh, id: read.id };
          setBase(at);
          setMe(read);
          keep(fresh);
          setPhase('in');
          return 'in' as const;
        });
      } catch (reason) {
        if (loginSequence !== sequence.current) return 'code' as const;
        throw reason;
      }
    },
    [commitStore, deletion, keep],
  );
  const signOut = useCallback(async () => {
    // Never abandon accepted deletion; a later sign-out retries incomplete local cleanup.
    if (deletion.inFlight()) await deletion.settle();
    if (deletion.claimed()) return retryDeletion();
    const closing = invalidate();
    await closeSession(
      base,
      cookie,
      async () => {
        // A newer sign-in owns the session a late revocation may no longer clear.
        if (closing === sequence.current) await forget();
      },
      me?.id,
    );
  }, [base, cookie, deletion, forget, invalidate, me?.id, retryDeletion]);

  const amend = useCallback((change: Partial<Me>) => {
    amended.current += 1;
    setMe((held) => (held ? { ...held, ...change } : held));
  }, []);
  const lost = useCallback(() => {
    if (deletion.claimed()) return;
    void forget();
  }, [deletion, forget]);

  const reread = useCallback(
    async (at: string) => {
      const origin = epoch.current;
      const version = amended.current;
      const mine = new AbortController();
      refreshing.current = mine;
      try {
        const who = await call(at, 'get', '/v1/auth/me', { signal: mine.signal });
        if (mine.signal.aborted) return;
        if (epoch.current !== origin || amended.current !== version) return;
        setMe((held) => (held && same(held, who) ? held : who));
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
  // Keep `headers` apart so an account amendment never restarts the clip player's source.
  const headers = useMemo<Record<string, string>>(() => {
    const held: Record<string, string> = {};
    const header = cookieHeader(cookie);
    if (header) held.Cookie = header;
    return held;
  }, [cookie]);

  const value = useMemo<Session>(
    () => ({
      phase,
      base,
      me,
      measurement: me?.measurement ?? PLAIN,
      readerTimezone: me?.readerTimezone ?? null,
      organizationTimezone: me?.organizationTimezone ?? 'UTC',
      cleanupPending,
      trouble,
      retry,
      headers,
      signIn,
      signOut,
      deleteAccount,
      retryDeletion,
      amend,
      lost,
    }),
    [
      phase,
      base,
      me,
      cleanupPending,
      trouble,
      retry,
      headers,
      signIn,
      signOut,
      deleteAccount,
      retryDeletion,
      amend,
      lost,
    ],
  );

  return <Held.Provider value={value}>{children}</Held.Provider>;
}
