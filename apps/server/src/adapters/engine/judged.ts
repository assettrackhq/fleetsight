// Which fixes the live feed judged while a unit's recompute waited to begin, so the recompute acts
// only on the ones it did not: kept in the unit's REPLAY row.
import { sql } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { calcState } from '../../db/schema.js';
import { type Pending, REPLAY } from './feed.js';

/// What a recompute reads of the row: the live feed judged every fix up to `to` but those in
/// `unheard`, from `from` on, the first fix it judged while the row waited; a start acted on before
/// that is none of the live feed's doing there (an orphan of an alert switched off mid-episode, say).
export type Judged = { to: Date; from: Date | undefined; unheard: [Date, Date][] };

export const judgedOf = (pending: Pending): Judged | undefined =>
  pending.live
    ? {
        to: new Date(pending.live),
        from: pending.liveFrom ? new Date(pending.liveFrom) : undefined,
        unheard: (pending.unheard ?? []).map(([a, b]) => [new Date(a), new Date(b)]),
      }
    : undefined;

/// Whether the live feed judged the fix at `at`.
export const judgedAt = (judged: Judged, at: Date): boolean =>
  at <= judged.to && !judged.unheard.some(([a, b]) => at >= a && at <= b);

/**
 * The row's `unheard` with a batch the live feed did not feed, from `first` to `last`, added when
 * it matters: at or before what the live feed judged, or before it judged anything while the row
 * waits. A batch newer than `live` is not judged by it anyway.
 */
export function withUnheard(
  pending: Pending | undefined,
  first: Date,
  last: Date,
): Pending['unheard'] {
  const kept = pending?.unheard;
  const matters = pending?.live
    ? first.getTime() <= Date.parse(pending.live)
    : pending?.began === undefined;
  return matters ? [...(kept ?? []), [first.toISOString(), last.toISOString()]] : kept;
}

/// Each row written as given, its `live` moved on to the newest fix the live feed took for its unit
/// when one is given, and `liveFrom` set at the first it took.
export async function savePending(fed: [string, Pending, Date?, Date?][]): Promise<void> {
  const rows = fed.flatMap(([id, pending, newest, first]) => {
    if (newest && pending.live && Date.parse(pending.live) >= newest.getTime()) return [];
    const live = newest ? newest.toISOString() : pending.live;
    return [
      { id, state: { ...pending, live, liveFrom: pending.liveFrom ?? first?.toISOString() } },
    ];
  });
  if (rows.length === 0) return;
  /// One statement for the batch: a fleet connecting at once has every unit waiting, and a commit
  /// each would hold the whole intake for the disk.
  await db.execute(sql`
    update ${calcState} set state = n.state
    from jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) as n(id text, state jsonb)
    where ${calcState.deviceKey} = n.id and ${calcState.name} = ${REPLAY}`);
}
