// Keyed, in-process turns of the engine: one unit keeps its order, unrelated units go beside it, and
// work that changes state shared by every unit (`ALL`) runs alone.
//
// The scheduler keeps the keys held by running turns, each with a count of the turns holding it, and
// a FIFO list of waiting turns. Each waiting turn is granted every key it needs at once, so no turn
// holds one key while waiting for another; a later turn touching a key an earlier waiting turn
// claimed waits behind it, and a waiting `ALL` turn holds every turn behind it back instead of being
// starved. Keys live only in the held map while a turn runs and in the waiting list while a turn
// waits, so nothing grows with the units seen. A turn that throws releases its keys before its
// caller sees the rejection. A queued turn runs in the async context that asked for it (the caller's
// organisation, its transaction), whatever context released the lane holds.
//
// A turn runs under a lease: the keys it holds, marked dead when the turn releases them. A `serially`
// called from inside a live lease is a nested turn of the same chain: it borrows the lease's keys
// (counted again, so a child outliving its parent keeps them held) and still counts as running. It
// may only borrow: asking for a key outside the lease (including `ALL`) is refused at once, because
// waiting on it while the parent holds its keys lets crossed nested turns and a keyed turn asking for
// `ALL` deadlock each other. A callback reactivated from a released turn's async context still sees
// that lease, but the lease is dead, so it queues as a root turn rather than borrowing keys nobody
// holds any more.
import { AsyncLocalStorage } from 'node:async_hooks';

export const ALL = '*';

/// A lane is a unit's key from `unitLane`, or `ALL` for the process-wide turn.
export type Lane = string;

export const unitLane = (vehicleId: string): Lane => `unit:${vehicleId}`;

/// The lane on an ident no unit holds yet: an ingest of an unknown ident and the claim that would
/// give it a unit hold the same lane, so the two cannot cross between reading the owners and
/// feeding the engine.
export const identLane = (ident: string): Lane => `ident:${ident}`;

/// What a running turn holds as seen by the calls inside its async context; `live` is cleared the
/// moment the turn releases its keys, so a callback that outlives it cannot borrow them.
type Lease = { keys: ReadonlySet<string>; live: boolean };

/// A turn asked for lanes its live lease does not hold. `writeTurn` catches it, takes `lanes` and
/// starts the write over.
export class LanesNeeded extends Error {
  constructor(
    readonly lanes: Lane[],
    holds: Lane[],
  ) {
    super(
      `nested serially cannot take new lanes (${lanes.join(', ')}); the live turn holds ${holds.join(', ') || 'none'}`,
    );
  }
}

type Waiting = {
  /// The keys this turn still has to acquire.
  keys: string[];
  /// Keys borrowed from the calling chain's live lease, already counted in `held`.
  borrowed: string[];
  enter: (lease: Lease) => Promise<unknown>;
  resolve: (value: unknown) => void;
  reject: (err: unknown) => void;
};

/// Each key with the number of running turns holding it (a chain's nested turns count separately).
const held = new Map<string, number>();
const waiting: Waiting[] = [];
/// Turns whose work is running, nested turns included: a turn on no keys still excludes `ALL`,
/// which starts only when nothing at all is running and nothing awaits release.
let running = 0;
const leases = new AsyncLocalStorage<Lease>();

function lanesOf(lanes: Lane | Lane[]): string[] {
  const list = Array.isArray(lanes) ? lanes : [lanes];
  if (list.includes(ALL)) return [ALL];
  return [...new Set(list)];
}

function addHeld(keys: Iterable<string>): void {
  for (const key of keys) held.set(key, (held.get(key) ?? 0) + 1);
}

function dropHeld(keys: Iterable<string>): void {
  for (const key of keys) {
    const left = (held.get(key) ?? 0) - 1;
    if (left > 0) held.set(key, left);
    else held.delete(key);
  }
}

function finish(lease: Lease, holds: string[]): void {
  lease.live = false;
  running -= 1;
  dropHeld(holds);
  pump();
}

function start(entry: Waiting, leaseKeys: string[]): void {
  /// Borrowed keys were counted when the call was made; new keys are counted as they are granted.
  const holds = [...entry.borrowed, ...entry.keys];
  running += 1;
  addHeld(entry.keys);
  const lease: Lease = { keys: new Set(leaseKeys), live: true };
  void Promise.resolve()
    .then(() => entry.enter(lease))
    .then(
      (value) => {
        finish(lease, holds);
        entry.resolve(value);
      },
      (err: unknown) => {
        finish(lease, holds);
        entry.reject(err);
      },
    );
}

const leaseKeysOf = (borrowed: string[], keys: string[]): string[] =>
  keys.includes(ALL) ? [ALL] : [...borrowed, ...keys];

function pump(): void {
  const claimed = new Set<string>();
  let at = 0;
  while (at < waiting.length) {
    const turn = waiting[at];
    if (!turn) break;
    if (turn.keys.includes(ALL)) {
      /// A borrowed ref outliving its parent means a nested turn still has work to do under keys a
      /// later `ALL` must exclude.
      if (running === 0 && held.size === 0 && claimed.size === 0) {
        waiting.splice(at, 1);
        start(turn, leaseKeysOf(turn.borrowed, turn.keys));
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
    start(turn, leaseKeysOf(turn.borrowed, turn.keys));
  }
}

/**
 * Runs `work` once every key in `lanes` is free. Turns asking for the same key run in the order they
 * were asked; turns on disjoint keys run beside each other. Keys are released before the returned
 * promise settles. Inside a running turn's async context, keys the live lease already holds are
 * borrowed instead of waited for, and counted so they stay held until the nested turn ends; a
 * nested call asking for any other key rejects at once, because holding its parent's keys while
 * waiting on them is a deadlock (crossed upgrades, or a keyed turn asking for `ALL`).
 */
export function serially<T>(lanes: Lane | Lane[], work: () => Promise<T>): Promise<T> {
  /// Taken here, at the call, because the queue may start this turn from another caller's context.
  const context = AsyncLocalStorage.snapshot();
  const asked = lanesOf(lanes);
  const enter = (lease: Lease) => context(() => leases.run(lease, work)) as Promise<unknown>;
  const parent = leases.getStore();
  const live = parent?.live ? parent : undefined;
  if (live !== undefined) {
    const extra = live.keys.has(ALL) ? [] : asked.filter((key) => !live.keys.has(key));
    if (extra.length > 0) {
      return Promise.reject(new LanesNeeded(extra, [...live.keys]));
    }
    /// A nested turn with nothing new to take cannot be blocked: it already holds what it touches.
    const borrowed = [...live.keys];
    addHeld(borrowed);
    return new Promise<T>((resolve, reject) => {
      start(
        {
          keys: [],
          borrowed,
          enter,
          resolve: resolve as (value: unknown) => void,
          reject,
        },
        borrowed,
      );
    });
  }
  return new Promise<T>((resolve, reject) => {
    waiting.push({
      keys: asked,
      borrowed: [],
      enter,
      resolve: resolve as (value: unknown) => void,
      reject,
    });
    pump();
  });
}

/// Runs `work` under a lease that holds nothing and is no turn: it waits for nobody, and a lane asked
/// for inside is refused with `LanesNeeded` instead of waited for.
export async function withoutLanes<T>(work: () => Promise<T>): Promise<T> {
  const lease: Lease = { keys: new Set(), live: true };
  try {
    return await leases.run(lease, work);
  } finally {
    lease.live = false;
  }
}

/// The keys currently held by running turns, for tests that the held set empties after use.
export const heldKeys = (): string[] => [...held.keys()];

/// The keys of the turns still waiting for a free lane, for tests of what is queued.
export const waitingKeys = (): string[] => waiting.flatMap((turn) => turn.keys);
