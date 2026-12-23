// Keyed, in-process turns of the engine: one unit keeps its order, unrelated units go beside it, and
// work that changes state shared by every unit (`ALL`) runs alone.
//
// The scheduler keeps the set of keys held by running turns and a FIFO list of waiting turns. Each
// waiting turn is granted every key it needs at once, so no turn holds one key while waiting for
// another; a later turn touching a key an earlier waiting turn claimed waits behind it, and a waiting
// `ALL` turn holds every turn behind it back instead of being starved. Keys live only in `held` while
// a turn runs and in the waiting list while a turn waits, so nothing grows with the units seen. A
// turn that throws releases its keys before its caller sees the rejection. A queued turn runs in the
// async context that asked for it (the caller's organisation, its transaction), whatever context
// released the lane holds. A lane the calling chain already holds is not waited for again: a write
// that took `ALL` before opening its transaction can call the domain's own lane-taking helpers
// without waiting on the lane it holds itself.
import { AsyncLocalStorage } from 'node:async_hooks';

export const ALL = '*';

/// A lane is a unit's key from `unitLane`, or `ALL` for the process-wide turn.
export type Lane = string;

export const unitLane = (vehicleId: string): Lane => `unit:${vehicleId}`;

/// The lane on an ident no unit holds yet: an ingest of an unknown ident and the claim that would
/// give it a unit hold the same lane, so the two cannot cross between reading the owners and
/// feeding the engine.
export const identLane = (ident: string): Lane => `ident:${ident}`;

type Waiting = {
  keys: string[];
  work: () => Promise<unknown>;
  resolve: (value: unknown) => void;
  reject: (err: unknown) => void;
};

const held = new Set<string>();
const waiting: Waiting[] = [];
/// Turns whose work is running, whatever keys they hold: a turn on no keys still excludes `ALL`,
/// which starts only when nothing at all is running.
let running = 0;
/// A turn as the work inside it sees it: its keys, whether it is still running, and the turn it was
/// started from.
type Chain = { keys: string[]; live: boolean; outer?: Chain };
/// Lanes the calling async chain already holds. Taking one of them again is a no-op, so work that
/// runs under `ALL` (an MCP write, which took the process lane before its transaction) can reach the
/// lane-taking domain helpers without waiting on the lane its own chain holds. Work that outlives its
/// turn keeps the context but not the lanes, so it waits like any other.
const inherited = new AsyncLocalStorage<Chain>();

/// The running turns the caller is inside of; empty outside any turn.
function insideOf(chain: Chain | undefined): Chain[] {
  const turns: Chain[] = [];
  for (let turn = chain; turn; turn = turn.outer) if (turn.live) turns.push(turn);
  return turns;
}

function lanesOf(lanes: Lane | Lane[]): string[] {
  const list = Array.isArray(lanes) ? lanes : [lanes];
  if (list.includes(ALL)) return [ALL];
  return [...new Set(list)];
}

function release(turn: Waiting): void {
  running -= 1;
  for (const key of turn.keys) held.delete(key);
  pump();
}

function start(turn: Waiting): void {
  running += 1;
  for (const key of turn.keys) held.add(key);
  void Promise.resolve()
    .then(turn.work)
    .then(
      (value) => {
        release(turn);
        turn.resolve(value);
      },
      (err: unknown) => {
        release(turn);
        turn.reject(err);
      },
    );
}

function pump(): void {
  const claimed = new Set<string>();
  let at = 0;
  while (at < waiting.length) {
    const turn = waiting[at];
    if (!turn) break;
    if (turn.keys.includes(ALL)) {
      if (running === 0 && claimed.size === 0) {
        waiting.splice(at, 1);
        start(turn);
      }
      /// `ALL` excludes everything: nothing behind it may start before it does.
      return;
    }
    const blocked =
      held.has(ALL) ||
      claimed.has(ALL) ||
      turn.keys.some((key) => held.has(key) || claimed.has(key));
    if (blocked) {
      for (const key of turn.keys) claimed.add(key);
      at += 1;
      continue;
    }
    waiting.splice(at, 1);
    start(turn);
  }
}

/**
 * Runs `work` once every key in `lanes` is free. Turns asking for the same key run in the order they
 * were asked; turns on disjoint keys run beside each other. Keys are released before the returned
 * promise settles.
 */
export function serially<T>(lanes: Lane | Lane[], work: () => Promise<T>): Promise<T> {
  /// Taken here, at the call, because the queue may start this turn from another caller's context.
  const context = AsyncLocalStorage.snapshot();
  const outer = inherited.getStore();
  const asked = lanesOf(lanes);
  const inside = insideOf(outer);
  const keys = asked.filter(
    (key) => !inside.some((turn) => turn.keys.includes(ALL) || turn.keys.includes(key)),
  );
  /// Nothing new to take, or nothing asked: queued, it would wait behind the turn it is part of.
  if (inside.length > 0 && keys.length === 0) return Promise.resolve().then(work);
  return new Promise<T>((resolve, reject) => {
    const chain: Chain = { keys, live: true, outer };
    waiting.push({
      keys,
      work: () =>
        context(() => inherited.run(chain, work)).finally(() => {
          chain.live = false;
        }),
      resolve: resolve as (value: unknown) => void,
      reject,
    });
    pump();
  });
}

/// The keys currently held by running turns, for tests that the held set empties after use.
export const heldKeys = (): string[] => [...held];

/// The keys of the turns still waiting for a free lane, for tests of what is queued.
export const waitingKeys = (): string[] => waiting.flatMap((turn) => turn.keys);
