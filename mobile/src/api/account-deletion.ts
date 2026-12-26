import { ApiError, cancelRequests, send } from './client';
import type { AccountDeletion } from './schema';
import {
  cookieHeader,
  markDeletion,
  type Pending,
  readDeletion,
  recoverDeletion,
} from './sign-out';

export interface AccountDeletionOwner {
  base: string;
  cookie: string | null;
  id?: string;
  commit: <T>(write: () => Promise<T>) => Promise<T>;
  invalidate: () => void;
  setBase: (base: string) => void;
  report: (message: string | null) => void;
  setPending: (pending: boolean) => void;
}

/** Acceptance, storage and files survive request expiry but never leak across identities. */
export function createAccountDeletion(owner: AccountDeletionOwner) {
  let running: Promise<void> | null = null;
  let accepted: Pending | null = null;

  function start(work: () => Promise<void>): Promise<void> {
    if (running !== null) return running;
    const held = work().finally(() => {
      if (running === held) running = null;
    });
    running = held;
    return held;
  }

  async function finish(record: Pending): Promise<void> {
    // The durable acceptance write precedes every auth or file removal.
    await markDeletion(record);
    await recoverDeletion();
  }

  async function retry(): Promise<void> {
    return start(async () => {
      try {
        let record: Pending | null = null;
        try {
          record = accepted ?? (await readDeletion());
        } catch (reason) {
          // An unreadable marker must recover through the guarded store path, never a new identity.
          if (accepted !== null) throw reason;
          await owner.commit(recoverDeletion);
        }
        if (record !== null) await owner.commit(() => finish(record));
        accepted = null;
        owner.setBase('');
        owner.setPending(false);
        owner.report(null);
        owner.invalidate();
      } catch (reason) {
        owner.setPending(true);
        owner.report(String(reason) || 'Local cleanup needs another try.');
        throw reason;
      }
    });
  }

  return {
    claimed: () => running !== null || accepted !== null,
    admit: async () => {
      if (running !== null || accepted !== null) return false;
      try {
        const record = await readDeletion();
        if (record === null) return true;
        accepted = record;
        owner.setPending(true);
        return false;
      } catch (reason) {
        owner.setPending(true);
        owner.report(String(reason) || 'Local cleanup needs another try.');
        throw reason;
      }
    },
    inFlight: () => running !== null,
    settle: async () => running?.catch(() => {}),
    retryDeletion: retry,
    deleteAccount: async (body: AccountDeletion): Promise<void> => {
      // An owner captured here pins this request to its original cookie and user.
      const base = owner.base;
      const cookie = owner.cookie ?? '';
      const id = owner.id;
      return start(async () => {
        const response = await send(base, 'delete', '/v1/auth/me', {
          cookie: cookieHeader(cookie),
          body,
          independent: true,
        });
        if (response.status !== 200) {
          const { error } = (await response.json().catch(() => ({}))) as { error?: string };
          throw new ApiError(response.status, error ?? `Request failed (${response.status}).`);
        }
        const record = { base, cookie, owner: id };
        accepted = record;
        cancelRequests();
        owner.setPending(true);
        try {
          await owner.commit(() => finish(record));
          accepted = null;
          owner.setPending(false);
          owner.invalidate();
        } catch (reason) {
          owner.report(String(reason) || 'Local cleanup needs another try.');
          throw reason;
        }
      });
    },
  };
}

export function cleanupMessage(reason: unknown): string {
  return reason instanceof ApiError
    ? `Delete account failed: ${reason.message}`
    : 'The server accepted deletion, but local cleanup failed. Use Retry local cleanup before signing in.';
}
