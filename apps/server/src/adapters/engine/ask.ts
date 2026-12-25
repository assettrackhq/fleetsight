// Asking for a unit's recompute: a new REPLAY row, or the one already waiting moved to serve the ask.
import { db } from '../../db/client.js';
import { calcState } from '../../db/schema.js';
import { newId } from '../../infra/id.js';
import { type HeardState, type Pending, pendingReplays, REPLAY, turnedAt } from './feed.js';
import { mergeHeldUntil } from './heard.js';
import { savePendingState, withHeardUnheard, withUnheard } from './judged.js';

/// Whether a cursor at `next` still has a moment at `at` to read.
const aheadOf = (next: string, after: boolean | undefined, at: Date) =>
  after ? at.getTime() > Date.parse(next) : at.getTime() >= Date.parse(next);

/// Whether a thread reads a moment it does not write for every calculator: before `cuts.from` only
/// those with an episode open are rewritten, so what a message there changes for the others would be
/// let go.
const unwritten = ({ next, cuts }: Pick<Pending, 'next' | 'cuts'>, at: Date) =>
  next !== undefined && cuts !== undefined && at.getTime() < Date.parse(cuts.from);

const placedAhead = (row: Pending, at: Date) =>
  !unwritten(row, at) && aheadOf(row.next ?? row.from, row.after, at);

/// Where the heard thread stands: its cursor, the start it waits to begin from, or, on a row written
/// before it had either, the row's own.
const heardEdge = ({ heard, next, from }: Pending) => heard?.next ?? heard?.from ?? next ?? from;

const heardAhead = (row: Pending, at: Date) =>
  !unwritten(row.heard ?? row, at) &&
  aheadOf(heardEdge(row), row.heard?.next !== undefined ? row.heard.after : row.after, at);

/// The earliest of ISO moments, as `toISOString` writes them.
const earliest = (...stamps: (string | undefined)[]) =>
  stamps.filter((one): one is string => one !== undefined).sort()[0];

/// A given-up thread starts again through its normal start when it never had a cursor; one that
/// had a cursor goes on from the new moment.
function resuming(cursor: string | undefined, at: string) {
  return cursor === undefined
    ? { from: at, after: undefined, givenUp: false }
    : { next: at, after: false, givenUp: false };
}

/// What an ask says of the heard thread alone: an earlier start than the placed one's, and how long
/// the live feed leaves its messages to the recompute.
export type HeardAsk = { from?: Date; heldUntil?: Record<string, string> };

/**
 * Asks the next sweep to recompute the unit from `from`; two asks keep the earlier moment. A
 * recompute under way reads every message from its next chunk on, so one there joins it by itself
 * once every calculator is rewritten. One behind was never fed, or would be fed and not written, so
 * the thread starts again from it:
 * from what was open then, which keeps what the chunks before it wrote. A message only the heard
 * thread reads restarts that thread alone, and the placed one keeps its cursor and what it wrote. A
 * thread that was given up goes on from the new message, past the chunk that failed, as a unit with
 * no row does.
 */
export async function requestReplay(
  vehicleId: string,
  from: Date,
  notFed?: [Date, Date],
  onlyHeard = false,
  heardAsk: HeardAsk = {},
  /// A placed episode held over a sweep does not itself change the heard thread's history.
  placedOnly = false,
): Promise<void> {
  const waiting = (await pendingReplays([vehicleId])).get(vehicleId);
  const unheard = notFed && !onlyHeard ? withUnheard(waiting, ...notFed) : waiting?.unheard;
  const heardUnheard = notFed ? withHeardUnheard(waiting, ...notFed) : waiting?.heard?.unheard;
  const start = from.toISOString();
  const heardStart = earliest(start, heardAsk.from?.toISOString()) ?? start;
  const heldUntil = mergeHeldUntil(waiting?.heard?.heldUntil, heardAsk.heldUntil);
  const heldChanged = JSON.stringify(heldUntil) !== JSON.stringify(waiting?.heard?.heldUntil);
  const noted: HeardState = {
    ...(heardUnheard !== undefined ? { unheard: heardUnheard } : {}),
    ...(heldUntil !== undefined ? { heldUntil } : {}),
  };
  const { reached, failures, began, cuts, live, liveFrom } = waiting ?? {};
  const heardBase: HeardState = waiting?.heard ?? (waiting ? { live, liveFrom } : {});
  const hasNote = waiting?.heard !== undefined || Object.keys(noted).length > 0;
  /// The heard thread as it stands before it begins again.
  const heardAnew: HeardState = {
    ...heardBase,
    ...noted,
    next: placedOnly ? heardBase.next : undefined,
    after: placedOnly ? heardBase.after : undefined,
    givenUp: placedOnly ? heardBase.givenUp : undefined,
    holeStart: placedOnly ? heardBase.holeStart : undefined,
    from: undefined,
  };
  const heardAt = new Date(heardStart);

  if (waiting && !waiting.heardOnly && (onlyHeard || placedAhead(waiting, from))) {
    const stays = heardAhead(waiting, heardAt);
    const resumesPlaced = waiting.givenUp === true && !onlyHeard;
    const resumesHeard = stays && waiting.heard?.givenUp === true;
    if (
      stays &&
      !resumesPlaced &&
      !resumesHeard &&
      unheard === waiting.unheard &&
      heardUnheard === waiting.heard?.unheard &&
      !heldChanged
    )
      return;
    const heard: HeardState = stays
      ? {
          ...heardBase,
          ...noted,
          ...(resumesHeard
            ? { ...resuming(waiting.heard?.next, heardStart), holeStart: undefined }
            : {}),
        }
      : { ...heardAnew, from: heardStart };
    const state: Pending = {
      ...waiting,
      ...(stays ? {} : { ask: newId() }),
      ...(resumesPlaced
        ? { ...resuming(waiting.next, start), held: false, prior: null, holeStart: undefined }
        : {}),
      ...(hasNote || !stays ? { heard } : {}),
      unheard,
    };
    /// A row that only takes a note keeps its place in the order the sweep takes them.
    if (stays) await savePendingState(vehicleId, state);
    else await writeReplay(vehicleId, state);
    return;
  }

  if (waiting?.heardOnly && onlyHeard && heardAhead(waiting, heardAt)) {
    if (heardUnheard !== waiting.heard?.unheard || heldChanged)
      await savePendingState(vehicleId, { ...waiting, heard: { ...heardBase, ...noted } });
    return;
  }

  const askedAt = waiting?.askedAt ?? new Date().toISOString();
  const asked = { from: start, ask: newId(), askedAt, began, live, liveFrom, unheard };
  if (onlyHeard) {
    await writeReplay(vehicleId, { ...asked, heardOnly: true, heard: heardAnew });
    return;
  }
  /// What the heard thread had not read yet stays ahead of it, also when that is before `from`.
  const unread = waiting && !waiting.heard?.givenUp ? heardEdge(waiting) : undefined;
  const heardFrom = earliest(heardStart, unread);
  const own = heardFrom !== undefined && heardFrom < start ? { from: heardFrom } : {};
  const placed = waiting?.heardOnly ? {} : { reached, failures, cuts };
  await writeReplay(vehicleId, {
    ...asked,
    ...placed,
    ...(waiting?.sweepRun ? { sweepRun: waiting.sweepRun } : {}),
    ...(hasNote || own.from ? { heard: { ...heardAnew, ...own } } : {}),
  });
}

async function writeReplay(vehicleId: string, state: Pending): Promise<void> {
  await db
    .insert(calcState)
    .values({ deviceKey: vehicleId, name: REPLAY, state, updatedAt: turnedAt() })
    .onConflictDoUpdate({
      target: [calcState.deviceKey, calcState.name],
      set: { state, updatedAt: turnedAt() },
    });
}
