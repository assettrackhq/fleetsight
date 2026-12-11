// State in this process's memory: right for one process, and forgotten by a restart, which costs
// one window of counts and a second step half set up.
import type { State } from './index.js';

type Held = { value: unknown; until: number };

/// How many writes pass between two sweeps of expired keys. A key is also dropped when it is read
/// after its time, so the sweep only bounds what nobody asks about again.
const SWEEP_EVERY = 1024;

export function memoryState(clock: () => number = Date.now): State {
  const held = new Map<string, Held>();
  let writes = 0;

  const live = (key: string, now: number): Held | undefined => {
    const one = held.get(key);
    if (one && one.until <= now) {
      held.delete(key);
      return undefined;
    }
    return one;
  };

  const put = (key: string, value: unknown, until: number, now: number) => {
    held.set(key, { value, until });
    writes += 1;
    if (writes % SWEEP_EVERY === 0) {
      for (const [k, one] of held) if (one.until <= now) held.delete(k);
    }
  };

  return {
    async get<T>(key: string) {
      return live(key, clock())?.value as T | undefined;
    },
    async set(key, value, ttl) {
      const now = clock();
      put(key, value, ttl === undefined ? Number.POSITIVE_INFINITY : now + ttl, now);
    },
    async add(key, value, ttl) {
      const now = clock();
      if (live(key, now)) return false;
      put(key, value, now + ttl, now);
      return true;
    },
    async delete(key) {
      held.delete(key);
    },
    async count(key, ttl) {
      const now = clock();
      const one = live(key, now);
      const count = ((one?.value as number | undefined) ?? 0) + 1;
      const until = one?.until ?? now + ttl;
      put(key, count, until, now);
      return { count, until };
    },
  };
}
