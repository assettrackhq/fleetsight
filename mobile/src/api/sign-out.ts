// Pending destruction is storage, outside the React lifecycle: it survives its component.
import * as Store from 'expo-secure-store';
import { clearHandoffFiles } from '../media/handoff';
import { ApiError, call, cancelRequests } from './client';

const PENDING = 'routly.signout';
const DELETION = 'routly.deletion';
export const NAME = 'fs_session';
export interface Pending {
  base: string;
  cookie: string;
  owner?: string;
  deleted?: boolean;
}

export const cookieHeader = (cookie: string | null): string | null =>
  cookie ? `${NAME}=${cookie}` : null;
const read = async (key: string): Promise<Pending | null> => {
  const raw = await Store.getItemAsync(key);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Pending;
    return typeof parsed.base === 'string' && typeof parsed.cookie === 'string' ? parsed : null;
  } catch {
    return null;
  }
};
export const readPending = () => read(PENDING);
export const readDeletion = () => read(DELETION);

export const markDeletion = async (record: Pending): Promise<void> => {
  // An unrelated accepted marker can never authorize clearing this session's stored credential.
  const existing = await readDeletion();
  if (existing && (existing.base !== record.base || existing.cookie !== record.cookie)) {
    throw new ApiError(0, 'Another account needs local cleanup before a new sign-in.');
  }
  await Store.setItemAsync(DELETION, JSON.stringify({ ...record, deleted: true }), {
    keychainAccessible: Store.WHEN_UNLOCKED,
  });
};

const clearPending = async (record: Pending): Promise<void> => {
  const owed = await readPending();
  if (!owed || owed.base !== record.base || owed.cookie !== record.cookie) return;
  if (record.owner !== undefined && owed.owner !== undefined && owed.owner !== record.owner) return;
  if (!owed.cookie || !(await revoke(owed.base, owed.cookie))) {
    await Store.deleteItemAsync(PENDING);
  }
};

/** Every accepted account deletion has a durable record before this can remove auth. */
export async function finishDeletion(record: Pending): Promise<void> {
  const durable = await readDeletion();
  if (!durable?.deleted || durable.base !== record.base || durable.cookie !== record.cookie) {
    throw new ApiError(
      0,
      'Local account deletion is not recorded. Retry cleanup before signing in.',
    );
  }
  // Propagate every rejection: no shared catch can present cleanup as successful.
  await Promise.all([
    Store.deleteItemAsync('routly.cookie'),
    clearPending(record),
    Promise.resolve().then(clearHandoffFiles),
  ]);
  // Read after completion: a concurrent third account must never lose its retry cookie.
  const still = await readPending();
  if (still?.base === record.base && still.cookie === record.cookie) {
    await Store.deleteItemAsync(PENDING);
  }
  await Store.deleteItemAsync(DELETION);
}

export const retryPending = async (): Promise<Pending | null> => {
  const deleted = await readDeletion();
  if (deleted) {
    await finishDeletion(deleted);
    return deleted;
  }
  const owed = await readPending();
  if (owed && (!owed.cookie || (await revoke(owed.base, owed.cookie)))) {
    await Store.deleteItemAsync(PENDING);
  }
  return null;
};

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

export const closeSession = async (
  at: string,
  cookie: string | null,
  forget: () => Promise<void>,
  owner?: string,
): Promise<void> => {
  // The independently cookied revocation starts before competing work is cancelled.
  const revocation = cookie ? revoke(at, cookie) : null;
  cancelRequests();
  if (revocation !== null && !(await revocation)) {
    await Store.setItemAsync(PENDING, JSON.stringify({ base: at, cookie, owner }), {
      keychainAccessible: Store.WHEN_UNLOCKED,
    }).catch(() => {});
  }
  await forget();
};
