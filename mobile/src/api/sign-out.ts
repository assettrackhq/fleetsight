// Pending revocation is a storage concern of its own, outside the React session lifecycle.
import * as Store from 'expo-secure-store';
import { ApiError, call, cancelRequests } from './client';

const PENDING = 'routly.signout';
export const NAME = 'fs_session';

export const cookieHeader = (cookie: string | null): string | null =>
  cookie ? `${NAME}=${cookie}` : null;

/** Resolves false when a revocation can be retried later; a 401 is already gone. */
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

export const retryPending = async (): Promise<void> => {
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

export const clearPending = async (): Promise<void> => {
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
