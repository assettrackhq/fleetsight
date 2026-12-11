// Who is signed in, and which install they are signed in to. Everything else reads both from here.
import * as Store from 'expo-secure-store';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { ApiError, call, send } from './client';
import type { Me } from './schema';

const INSTALL = 'fleetsight.install';
const COOKIE = 'fleetsight.cookie';
const NAME = 'fs_session';

/**
 * The phone keeps the cookie twice over: the platform's own jar answers the app's own requests,
 * and this copy is handed to the video player, which opens its own connection and does not share
 * that jar.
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
  /** What the clip player must send, because it does not share the app's cookie jar. */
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
    process.env.EXPO_PUBLIC_FLEETSIGHT_URL ??
    '';
  if (!held) return '';
  try {
    return addressOf(held);
  } catch {
    return '';
  }
};

export function SessionProvider({ children }: { children: ReactNode }) {
  const [phase, setPhase] = useState<Phase>('starting');
  const [base, setBase] = useState('');
  const [cookie, setCookie] = useState<string | null>(null);
  const [me, setMe] = useState<Me | null>(null);

  // The cookie outlives the process, so a launch asks the install who this is before it asks
  // for a password.
  useEffect(() => {
    let alive = true;
    (async () => {
      const saved = await lastInstall();
      const held = await Store.getItemAsync(COOKIE).catch(() => null);
      if (!alive) return;
      setBase(saved);
      setCookie(held);
      if (!saved) return setPhase('out');
      try {
        const who = await call(saved, 'get', '/v1/auth/me');
        if (!alive) return;
        setMe(who);
        setPhase('in');
      } catch {
        if (alive) setPhase('out');
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const signIn = useCallback(
    async (url: string, email: string, password: string, code?: string) => {
      const at = addressOf(url);
      const answer = await send(at, 'post', '/v1/auth/sign-in', {
        body: { email, password, ...(code ? { code } : {}) },
      });
      if (!answer.ok) {
        const read = (await answer.json().catch(() => ({}))) as { error?: string };
        throw new ApiError(answer.status, read.error ?? 'That did not sign you in.');
      }
      const read = (await answer.json()) as Me | { twoFactor: true };
      if (!('id' in read)) return 'code' as const;
      const fresh = cookieOf(answer);
      setBase(at);
      setMe(read);
      setCookie(fresh);
      setPhase('in');
      await Store.setItemAsync(INSTALL, at).catch(() => {});
      // The cookie is a bearer of the whole session: it stays out of reach while the phone is locked.
      if (fresh)
        await Store.setItemAsync(COOKIE, fresh, {
          keychainAccessible: Store.WHEN_UNLOCKED,
        }).catch(() => {});
      return 'in' as const;
    },
    [],
  );

  const forget = useCallback(async () => {
    setMe(null);
    setCookie(null);
    setPhase('out');
    await Store.deleteItemAsync(COOKIE).catch(() => {});
  }, []);

  const signOut = useCallback(async () => {
    // The install is told first, so the session dies on the server even if this phone is wiped
    // straight after; a refused sign-out still signs the phone out.
    await call(base, 'post', '/v1/auth/sign-out').catch(() => {});
    await forget();
  }, [base, forget]);

  const amend = useCallback(
    (change: Partial<Me>) => setMe((held) => (held ? { ...held, ...change } : held)),
    [],
  );
  const lost = useCallback(() => void forget(), [forget]);
  // Held apart from the rest: the player's source is rebuilt when this object changes, and a clip
  // must not restart because `me` was amended.
  const headers = useMemo<Record<string, string>>(() => {
    const held: Record<string, string> = {};
    if (cookie) held.Cookie = `${NAME}=${cookie}`;
    return held;
  }, [cookie]);

  const value = useMemo<Session>(
    () => ({ phase, base, me, headers, signIn, signOut, amend, lost }),
    [phase, base, me, headers, signIn, signOut, amend, lost],
  );

  return <Held.Provider value={value}>{children}</Held.Provider>;
}
