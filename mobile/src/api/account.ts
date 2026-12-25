// Writes a person makes to their own account. A 401 here is usually a wrong current password,
// which means the form should say so and let the person try again: it is not the session ending,
// so these calls never sign the phone out the way `useSend` does. Public recovery calls carry no
// cookie and never depend on a session at all.
import { useCallback, useEffect, useRef, useState } from 'react';
import { call, type Options } from './client';
import type { Answer, Route, Verb } from './schema';
import { useSession } from './session';

export interface AccountWrite<P extends Route, M extends Verb<P>> {
  send: (options?: Options<P, M>) => Promise<Answer<P, M> | null>;
  busy: boolean;
  error: string | null;
  /** Drops a refusal once a screen has cleared its secret fields and waits for another try. */
  clearError: () => void;
}

export function useAccountWrite<P extends Route, M extends Verb<P>>(
  method: M,
  path: P,
): AccountWrite<P, M> {
  const { base } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    return () => {
      alive.current = false;
    };
  }, []);

  const send = useCallback(
    async (options: Options<P, M> = {}) => {
      setBusy(true);
      setError(null);
      try {
        return await call(base, method, path, options);
      } catch (reason) {
        if (alive.current) setError(reason instanceof Error ? reason.message : String(reason));
        return null;
      } finally {
        if (alive.current) setBusy(false);
      }
    },
    [base, method, path],
  );

  return { send, busy, error, clearError: useCallback(() => setError(null), []) };
}

/** The reset letter is answered the same whether or not the address signs in anywhere. */
export const requestResetLetter = (base: string, email: string) =>
  call(base, 'post', '/v1/auth/forgot', { body: { email }, cookie: null });

/** The token's hash is all the install keeps, and the call carries no session of its own. */
export const resetPassword = (base: string, token: string, password: string) =>
  call(base, 'post', '/v1/auth/reset', { body: { token, password }, cookie: null });

/** The link is its own proof; a signed-in phone keeps its current session when it confirms. */
export const confirmEmailToken = (base: string, token: string) =>
  call(base, 'post', '/v1/auth/email/confirm', { body: { token } });

/** Reads the person again after a change the write answered only with `{ ok: true }`. */
export const refreshMe = (base: string) => call(base, 'get', '/v1/auth/me');
