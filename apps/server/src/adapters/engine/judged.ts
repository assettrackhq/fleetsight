// Which fixes the live feed judged while a unit's recompute waited to begin, so the recompute acts
// only on the ones it did not: kept in the unit's REPLAY row.
import { and, eq } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { calcState } from '../../db/schema.js';
import { type HeardState, type Pending, REPLAY, type Unheard } from './feed.js';

/// What a recompute reads of the row: the live feed judged every fix up to `to` but those in
/// `unheard`, from `from` on, the first fix it judged while the row waited; a start acted on before
/// that is none of the live feed's doing there (an orphan of an alert switched off mid-episode, say).
export type Judged = { to: Date; from: Date | undefined; unheard: [Date, Date][] };

export const judgedOf = (
  pending: Pending,
  heard?: Pick<HeardState, 'live' | 'liveFrom' | 'unheard'>,
): Judged | undefined => {
  const live = heard ? heard.live : pending.live;
  if (!live) return undefined;
  const liveFrom = heard ? heard.liveFrom : pending.liveFrom;
  const unheard = heard ? (heard.unheard ?? pending.unheard) : pending.unheard;
  return {
    to: new Date(live),
    from: liveFrom ? new Date(liveFrom) : undefined,
    unheard: (unheard ?? []).map(([a, b]) => [new Date(a), new Date(b)]),
  };
};

/// Whether the live feed judged the fix at `at`.
export const judgedAt = (judged: Judged, at: Date): boolean =>
  at <= judged.to && !judged.unheard.some(([a, b]) => at >= a && at <= b);

/// The heard thread's pair. A row that holds none was written when the row's own pair covered every
/// message the live feed judged.
export const heardPair = ({ heard, live, liveFrom }: Pending): HeardState =>
  heard ?? { live, liveFrom };

/**
 * The row's `unheard` with a batch the live feed did not feed, from `first` to `last`, added when
 * it matters: while the row has not begun every held batch matters, because the live feed can go
 * on and move `live` past it; once it has begun only a batch at or before what the live feed
 * judged matters, and one newer than `live` is not judged by it anyway.
 */
function addedUnheard(
  pending: Pending | undefined,
  kept: Unheard | undefined,
  first: Date,
  last: Date,
): Unheard | undefined {
  /// The newest either thread judged: a batch without a place may lie past the last fix and still
  /// before the last message heard.
  const judged = [pending?.live, pending?.heard?.live].flatMap((one) =>
    one ? [Date.parse(one)] : [],
  );
  const matters =
    pending?.began === undefined || (judged.length > 0 && first.getTime() <= Math.max(...judged));
  return matters ? [...(kept ?? []), [first.toISOString(), last.toISOString()]] : kept;
}

export function withUnheard(
  pending: Pending | undefined,
  first: Date,
  last: Date,
): Pending['unheard'] {
  return addedUnheard(pending, pending?.unheard, first, last);
}

/// The heard thread's own misses. A row written before it had a list kept them only on the row, so
/// start from that list here and read it as the fallback in `judgedOf`.
export function withHeardUnheard(
  pending: Pending | undefined,
  first: Date,
  last: Date,
): HeardState['unheard'] {
  return addedUnheard(pending, pending?.heard?.unheard ?? pending?.unheard, first, last);
}

/// Each thread's newest and first message the live feed judged, either absent when not fed.
export type Fed = {
  placed?: [Date | undefined, Date | undefined];
  heard?: [Date | undefined, Date | undefined];
  heardUnheard?: [Date, Date];
};

/// Moves a pair's `live` and `liveFrom` on to its newest message when it is later, as the live
/// feed judged it; undefined when there is nothing to move.
function moved(
  live: string | undefined,
  liveFrom: string | undefined,
  [newest, first]: [Date | undefined, Date | undefined],
): { live?: string; liveFrom?: string } | undefined {
  if (newest && live && Date.parse(live) >= newest.getTime()) return undefined;
  return {
    live: newest ? newest.toISOString() : live,
    liveFrom: liveFrom ?? first?.toISOString(),
  };
}

/// Each row written as given, its placed and heard cursors each moved to the newest message the
/// live feed took for that thread, and each `liveFrom` set at the first it took.
export async function savePending(fed: [string, Pending, Fed][]): Promise<void> {
  for (const [vehicleId, pending, pair] of fed) {
    /// Seeded before the placed pair moves on.
    let state: Pending = { ...pending, heard: heardPair(pending) };
    let changed = false;
    if (pair.placed) {
      const placed = moved(state.live, state.liveFrom, pair.placed);
      if (placed) {
        state = { ...state, ...placed };
        changed = true;
      }
    }
    if (pair.heard) {
      const heard = moved(state.heard?.live, state.heard?.liveFrom, pair.heard);
      if (heard) {
        state = { ...state, heard: { ...(state.heard ?? {}), ...heard } };
        changed = true;
      }
    }
    if (pair.heardUnheard) {
      const unheard = withHeardUnheard(state, ...pair.heardUnheard);
      if (unheard !== state.heard?.unheard) {
        state = { ...state, heard: { ...(state.heard ?? {}), unheard } };
        changed = true;
      }
    }
    if (!changed) continue;
    await db
      .update(calcState)
      .set({ state })
      .where(and(eq(calcState.deviceKey, vehicleId), eq(calcState.name, REPLAY)));
  }
}

/// Writes a row's state whole, as when a late batch records more of what the live feed missed.
export async function savePendingState(vehicleId: string, state: Pending): Promise<void> {
  await db
    .update(calcState)
    .set({ state })
    .where(and(eq(calcState.deviceKey, vehicleId), eq(calcState.name, REPLAY)));
}
