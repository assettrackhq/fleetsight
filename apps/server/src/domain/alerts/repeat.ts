// Whether an engine edge repeats one this alert already acted on for the same unit and zone. A
// recompute can move an episode's beginning, which changes the transition id and so the firing
// key, though the start or the end was already told.
import { and, asc, eq, gt, gte, lt, or, sql } from 'drizzle-orm';
import { alertTransition } from '../../adapters/engine/index.js';
import { SECOND_MS } from '../../config/time.js';
import { db } from '../../db/client.js';
import { type AlertRow, alertFiring } from '../../db/schema.js';
import type { Firing } from './fire.js';

export const num = (v: unknown) => (typeof v === 'number' ? v : null);

/// Firings of the same zone as `f`, when it names one: an inside zone trigger is one episode per
/// zone, so its start pairs, cools, counts towards the cap and repeats with that zone's alone.
export const sameZone = (f: Firing) =>
  f.place?.zoneId ? sql`${alertFiring.trigger} ->> 'zoneId' = ${f.place.zoneId}` : undefined;

/// When an end's episode began: its duration back from its end.
export const beganAt = (f: Firing) => {
  const duration = num(f.t.data.duration);
  return duration === null ? null : new Date(f.t.timestamp.getTime() - duration * SECOND_MS);
};

/// Fired firings of this alert and unit since its trigger last changed, in the same zone as `f`.
const told = (row: Pick<AlertRow, 'id' | 'triggerEditedAt'>, f: Firing) =>
  and(
    eq(alertFiring.alertId, row.id),
    eq(alertFiring.vehicleId, f.t.vehicleId),
    eq(alertFiring.status, 'fired'),
    gte(alertFiring.at, row.triggerEditedAt),
    sameZone(f),
  );

/**
 * Whether this engine edge is one already told: a start moved earlier onto a start that was told
 * with no end between them, or an end of an episode whose beginning had an end told at or after it.
 * Only fired rows count, so a late, cooled or capped firing with no action suppresses nothing; an
 * end in the same batch between two starts is the episode's own end, so it separates them.
 */
export async function repeatedEdge(
  row: Pick<AlertRow, 'id' | 'triggerEditedAt'>,
  f: Firing,
  start: { at: Date } | undefined,
  batchEnds: readonly Date[] = [],
): Promise<boolean> {
  if (!alertTransition(f.t.type)) return false;
  const at = f.t.timestamp;
  if (f.edge === 'start') {
    const [next] = await db
      .select({ at: alertFiring.at })
      .from(alertFiring)
      .where(and(told(row, f), eq(alertFiring.edge, 'start'), gt(alertFiring.at, at)))
      .orderBy(asc(alertFiring.at))
      .limit(1);
    if (!next) return false;
    if (batchEnds.some((end) => end >= at && end < next.at)) return false;
    const [ended] = await db
      .select({ id: alertFiring.id })
      .from(alertFiring)
      .where(
        and(
          told(row, f),
          eq(alertFiring.edge, 'end'),
          gte(alertFiring.at, at),
          lt(alertFiring.at, next.at),
        ),
      )
      .limit(1);
    return ended === undefined;
  }
  const began = start?.at ?? beganAt(f) ?? at;
  /// An end belongs to this episode when it is this episode's own end: the same moment, or an end
  /// whose episode began before this one ended. A later distinct episode's end began after it.
  const [ended] = await db
    .select({ id: alertFiring.id })
    .from(alertFiring)
    .where(
      and(
        told(row, f),
        eq(alertFiring.edge, 'end'),
        gte(alertFiring.at, began),
        or(
          eq(alertFiring.at, at),
          sql`${alertFiring.trigger} ->> 'duration' is not null and ${alertFiring.at} - ((${alertFiring.trigger} ->> 'duration')::double precision * interval '1 second') < ${at}`,
        ),
      ),
    )
    .limit(1);
  return ended !== undefined;
}
