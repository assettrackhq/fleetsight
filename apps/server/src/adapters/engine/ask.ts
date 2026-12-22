// Asking for a unit's recompute: a new REPLAY row, or the one already waiting moved to serve the ask.
import { db } from '../../db/client.js';
import { calcState } from '../../db/schema.js';
import { newId } from '../../infra/id.js';
import { type Pending, pendingReplays, REPLAY, turnedAt } from './feed.js';
import { savePendingState, withUnheard } from './judged.js';

/// Whether a cursor at `next` (or `fallback` before it starts) still has a moment at `at` to read.
const aheadOf = (
  next: string | undefined,
  after: boolean | undefined,
  fallback: string,
  at: Date,
) => {
  const edge = Date.parse(next ?? fallback);
  return after ? at.getTime() > edge : at.getTime() >= edge;
};

/// Whether a moment is still ahead of both cursors.
const ahead = (pending: Pending, at: Date) =>
  aheadOf(pending.next, pending.after, pending.from, at) &&
  aheadOf(
    pending.heard?.next ?? pending.next,
    pending.heard?.next !== undefined ? pending.heard.after : pending.after,
    pending.from,
    at,
  );

/**
 * Asks the next sweep to recompute the unit from `from`; two asks keep the earlier moment. A
 * recompute under way reads every fix from its next chunk on, so a fix there joins it by itself. One
 * behind that was never fed, and the states have moved past it, so the recompute starts again from
 * it: from what was open then, which keeps what the chunks before it wrote. A thread that was given up
 * goes on from the new message, past the chunk that failed, as a unit with no row does.
 */
export async function requestReplay(
  vehicleId: string,
  from: Date,
  notFed?: [Date, Date],
): Promise<void> {
  const waiting = (await pendingReplays([vehicleId])).get(vehicleId);
  const unheard = notFed ? withUnheard(waiting, ...notFed) : waiting?.unheard;
  if (waiting && ahead(waiting, from)) {
    const resumed = { next: from.toISOString(), after: false, givenUp: false };
    const { heard } = waiting;
    if (unheard !== waiting.unheard || waiting.givenUp || heard?.givenUp)
      await savePendingState(vehicleId, {
        ...waiting,
        ...(waiting.givenUp ? { ...resumed, held: false, prior: null } : {}),
        ...(heard?.givenUp ? { heard: { ...heard, ...resumed } } : {}),
        unheard,
      });
    return;
  }
  const cursors = [
    waiting?.givenUp ? undefined : waiting?.next,
    waiting?.heard?.givenUp ? undefined : waiting?.heard?.next,
  ]
    .filter((one): one is string => one !== undefined)
    .map((one) => Date.parse(one))
    .filter(Number.isFinite);
  const restartAt = new Date(Math.min(from.getTime(), ...cursors));
  const { reached, failures, began, live, liveFrom } = waiting ?? {};
  const heard = waiting?.heard
    ? {
        reached: waiting.heard.reached,
        failures: waiting.heard.failures,
        live: waiting.heard.live,
        liveFrom: waiting.heard.liveFrom,
      }
    : undefined;
  const asked = { from: restartAt.toISOString(), ask: newId() };
  const state: Pending = {
    ...asked,
    reached,
    failures,
    began,
    live,
    liveFrom,
    ...(heard ? { heard } : {}),
    unheard,
  };
  await db
    .insert(calcState)
    .values({ deviceKey: vehicleId, name: REPLAY, state, updatedAt: turnedAt() })
    .onConflictDoUpdate({
      target: [calcState.deviceKey, calcState.name],
      set: { state, updatedAt: turnedAt() },
    });
}
