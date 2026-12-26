// Pending destruction is storage, outside the React lifecycle: it survives its component.
import * as Store from 'expo-secure-store';
import { useSyncExternalStore } from 'react';
import { clearHandoffFiles } from '../media/handoff';
import { ApiError, call, cancelRequests } from './client';
import { addressOf, INSTALL } from './install';

const PENDING = 'routly.signout';
const DELETION = 'routly.deletion';
export const COOKIE = 'routly.cookie';
export const NAME = 'fs_session';
export interface Pending {
  base: string;
  cookie: string;
  owner?: string;
  deleted?: boolean;
}

export const cookieHeader = (cookie: string | null): string | null =>
  cookie ? `${NAME}=${cookie}` : null;

// One queue for the process, as there is one store: a late write cannot overtake another sign-in,
// sign-out or deletion. A queued write must not queue another and wait for it.
let writing: Promise<unknown> = Promise.resolve();
export const commitStore = <T>(write: () => Promise<T>): Promise<T> => {
  const committed = writing.then(write);
  writing = committed.catch(() => {});
  return committed;
};

const read = async (key: string): Promise<Pending[]> => {
  const raw = await Store.getItemAsync(key);
  // SecureStore distinguishes an absent value (null) from a present empty string.
  if (raw === null) return [];
  try {
    const records = [JSON.parse(raw) as Pending | Pending[]].flat();
    if (key === PENDING && records.length === 0) throw new Error('Malformed sign-out record');
    if (
      key === PENDING &&
      !records.every((one) => {
        if (typeof one?.base !== 'string' || typeof one.cookie !== 'string') return false;
        if (!one.base || !one.cookie.trim()) return false;
        try {
          return addressOf(one.base) === one.base;
        } catch {
          return false;
        }
      })
    ) {
      throw new Error('Malformed sign-out record');
    }
    return records.filter((one) => typeof one?.base === 'string' && typeof one.cookie === 'string');
  } catch {
    if (key === PENDING) {
      throw new Error(
        'The saved sign-out record is invalid. Abandon the pending sign-out to continue.',
      );
    }
    return [];
  }
};
const readPending = () => read(PENDING);
export const readDeletion = async (): Promise<Pending | null> => (await read(DELETION))[0] ?? null;

const matches = (one: Pending, other: Pending): boolean =>
  one.base === other.base && one.cookie === other.cookie;

// Whether an attempt has failed for a revocation still on record; the sign-in screen watches it.
let stalled = false;
const watchers = new Set<() => void>();
const publish = (next: boolean): void => {
  stalled = next;
  for (const watcher of watchers) watcher();
};
export const useStalledSignOut = (): boolean =>
  useSyncExternalStore(
    (watcher) => {
      watchers.add(watcher);
      return () => watchers.delete(watcher);
    },
    () => stalled,
    () => stalled,
  );

const writePending = async (owed: Pending[]): Promise<void> => {
  if (owed.length === 0) {
    await Store.deleteItemAsync(PENDING);
    publish(false);
    return;
  }
  await Store.setItemAsync(PENDING, JSON.stringify(owed.length === 1 ? owed[0] : owed), {
    keychainAccessible: Store.WHEN_UNLOCKED,
  });
};

const dropPending = async (retired: (one: Pending) => boolean): Promise<void> => {
  const owed = await readPending();
  const kept = owed.filter((one) => !retired(one));
  if (kept.length !== owed.length) await writePending(kept);
};

export const markDeletion = async (record: Pending): Promise<void> => {
  // An unrelated accepted marker can never authorize clearing this session's stored credential.
  const existing = await readDeletion();
  if (existing && !matches(existing, record)) {
    throw new ApiError(0, 'Another account needs local cleanup before a new sign-in.');
  }
  await Store.setItemAsync(DELETION, JSON.stringify({ ...record, deleted: true }), {
    keychainAccessible: Store.WHEN_UNLOCKED,
  });
};

/** Every accepted account deletion has a durable record before this can remove auth. */
export async function finishDeletion(record: Pending): Promise<void> {
  const durable = await readDeletion();
  if (!durable?.deleted || !matches(durable, record)) {
    throw new ApiError(
      0,
      'Local account deletion is not recorded. Retry cleanup before signing in.',
    );
  }
  // Propagate every rejection: no shared catch can present cleanup as successful.
  await Promise.all([
    Store.deleteItemAsync(COOKIE),
    dropPending((one) => matches(one, record)),
    Promise.resolve().then(clearHandoffFiles),
  ]);
  await Store.deleteItemAsync(DELETION);
}

export const recoverDeletion = async (): Promise<Pending | null> => {
  const deleted = await readDeletion();
  if (deleted) await finishDeletion(deleted);
  return deleted;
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

// The stored cookie goes before the record that disowns it: a removal that fails keeps the record,
// and with it savedCookie()'s refusal to restore that session.
const retire = (retired: (one: Pending) => boolean, abandon = false): Promise<void> =>
  commitStore(async () => {
    let owed: Pending[];
    try {
      owed = await readPending();
    } catch (reason) {
      if (!abandon) throw reason;
      // Explicit discard is the reconciliation for a record that cannot identify a session.
      await Store.deleteItemAsync(COOKIE);
      // The guard must survive a failure to remove the credential it protects.
      await Store.deleteItemAsync(PENDING);
      publish(false);
      return;
    }
    const base = await Store.getItemAsync(INSTALL);
    const cookie = await Store.getItemAsync(COOKIE);
    if (!abandon && cookie && owed.length > 0 && !base) {
      throw new Error('The stored install is missing. Abandon the pending sign-out to continue.');
    }
    if (
      cookie &&
      (abandon || (base && owed.some((one) => retired(one) && matches(one, { base, cookie }))))
    ) {
      await Store.deleteItemAsync(COOKIE);
    }
    await dropPending(retired);
  });

/** Gives up on every recorded revocation. The sessions stay signed out on this phone. */
export const abandonSignOut = (): Promise<void> => retire(() => true, true);

// Only the storage steps are queued: an install that never answers holds up no sign-in.
const settle = async (record: Pending, revocation: Promise<boolean>): Promise<void> => {
  try {
    if (await revocation) await retire((one) => matches(one, record));
    else await commitStore(async () => publish((await readPending()).length > 0));
  } catch {
    // An unresolved identity must not hide the explicit recovery action after a restart.
    publish(true);
  }
};

export const retryRevocations = async (): Promise<void> => {
  const owed = await commitStore(async () => {
    try {
      return await readPending();
    } catch {
      publish(true);
      return [];
    }
  });
  // An optional identity read cannot reject startup or stop the independent retries.
  const installed = owed.length
    ? await commitStore(() => Store.getItemAsync(INSTALL)).catch(() => null)
    : null;
  // Without a readable install identity, recovery is actionable even when revocation never settles.
  if (owed.length > 0 && !installed) publish(true);
  await Promise.all(owed.map((one) => settle(one, revoke(one.base, one.cookie))));
};

/** The cookie to restore; one a sign-out has on record is removed instead. Run it in commitStore. */
export const savedCookie = async (): Promise<string | null> => {
  const owed = await readPending();
  const cookie = await Store.getItemAsync(COOKIE);
  if (!cookie || owed.length === 0) {
    return cookie;
  }
  const base = await Store.getItemAsync(INSTALL);
  if (!base) {
    publish(true);
    throw new Error('The stored install is missing. Abandon the pending sign-out to continue.');
  }
  if (!base || !owed.some((one) => matches(one, { base, cookie }))) return cookie;
  await Store.deleteItemAsync(COOKIE).catch(() => {});
  return null;
};

/** Resolves once this phone is signed out; the install's answer is settled behind it. */
export const closeSession = async (
  at: string,
  cookie: string | null,
  forget: () => Promise<void>,
  owner?: string,
): Promise<void> => {
  const record = cookie ? { base: at, cookie, owner } : null;
  // The independently cookied revocation starts before competing work is cancelled.
  const revocation = record && revoke(record.base, record.cookie);
  cancelRequests();
  const closed = commitStore(async () => {
    // The record precedes the removal: a stop between the two still finds the sign-out.
    if (record) {
      await readPending()
        .then((owed) => writePending([...owed.filter((one) => !matches(one, record)), record]))
        .catch(() => {});
    }
    await forget();
  });
  // Queued behind the record, so even an immediate answer finds it to retire.
  if (record && revocation) void settle(record, revocation);
  await closed;
};
