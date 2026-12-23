// A wait that grows after repeated wrong answers, counted in the installed state.
import { limits } from '../config/limits.js';
import { SECOND_MS } from '../config/time.js';
import { state } from '../ports/index.js';

type Run = { failures: number; last: number };

/// A doubling wait, so five wrong passwords cost a second and fifteen cost the whole ceiling. The
/// try after the `attempts`-th wrong answer is the first that waits, as the setting says.
const waitAfter = (failures: number): number => {
  const over = failures - limits.access.attempts + 1;
  if (over <= 0) return 0;
  return Math.min(limits.access.attemptWaitMost, SECOND_MS * 2 ** (over - 1));
};

const keyOf = (key: string) => `tries:${key}`;

/** Milliseconds this key must wait before its next try is looked at; zero means now. */
export async function waitLeft(key: string, now = Date.now()): Promise<number> {
  const run = await state().get<Run>(keyOf(key));
  if (!run) return 0;
  return Math.max(0, run.last + waitAfter(run.failures) - now);
}

/**
 * Claims the key's one try in flight, and gives back what ends it, or null while another holds it.
 * Without it a burst of guesses all read the same count before any of them adds to it, and the
 * wait meant to follow the fifth wrong answer follows none of them.
 */
export async function takeTurn(key: string): Promise<(() => Promise<void>) | null> {
  const turn = `turn:${key}`;
  /// Expires on its own, so a process that dies holding it does not lock the account.
  if (!(await state().add(turn, true, limits.access.attemptHold))) return null;
  return () => state().delete(turn);
}

/// The window restarts on every failure: a run is forgotten only once it has been quiet that long.
/// Read-then-write is exact because a key's failures are noted only by the holder of its turn.
export async function noteFailure(key: string, now = Date.now()): Promise<void> {
  const run = await state().get<Run>(keyOf(key));
  const failures = (run?.failures ?? 0) + 1;
  await state().set<Run>(keyOf(key), { failures, last: now }, limits.access.attemptWindow);
}

/// Counts one more of `key` in its window: zero while the window has room for it, else the seconds
/// until the window closes. For a call anyone may make that costs the server something each time.
export async function roomWait(
  key: string,
  most: number,
  window: number,
  now = Date.now(),
): Promise<number> {
  const run = await state().count(key, window);
  return run.count <= most ? 0 : Math.max(1, Math.ceil((run.until - now) / SECOND_MS));
}

export async function clearFailures(key: string): Promise<void> {
  await state().delete(keyOf(key));
}
