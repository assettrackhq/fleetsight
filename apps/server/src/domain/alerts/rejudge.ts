// What a recompute derives again for fixes the live feed already judged while the recompute waited
// to begin: written, so the firings list shows it, but not acted on a second time.
import { type AnyColumn, and, eq, gte, lte, notExists, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { db } from '../../db/client.js';
import { type AlertRow, alertFiring } from '../../db/schema.js';
import { beganAt, type Firing } from './fire.js';

/**
 * Whether a recompute's firing repeats what the live feed judged up to `judgedTo`. A start at or
 * before it was judged there, whatever moment the recompute finds for it; a later one while a start
 * acted on is still open is that episode found again. An end acts only when it closes a start that
 * was not passed over as judged and has no end since, so the live feed's open start is closed once
 * and a closed one is not closed again. A start the live feed acted on whose episode the recompute
 * puts earlier, or ends before `judgedTo`, stays open in the firings list.
 */
export async function judgedLive(
  row: Pick<AlertRow, 'id'>,
  f: Firing,
  start: { status: string; at: Date } | undefined,
  judgedTo: Date,
): Promise<boolean> {
  const mine = (t: { alertId: AnyColumn; vehicleId: AnyColumn; trigger: AnyColumn }) =>
    and(
      eq(t.alertId, row.id),
      eq(t.vehicleId, f.t.vehicleId),
      f.place?.zoneId ? sql`${t.trigger} ->> 'zoneId' = ${f.place.zoneId}` : undefined,
    );
  if (f.edge === 'start') {
    if (f.t.timestamp <= judgedTo) return true;
    const ends = alias(alertFiring, 'ends');
    const [open] = await db
      .select({ id: alertFiring.id })
      .from(alertFiring)
      .where(
        and(
          mine(alertFiring),
          eq(alertFiring.edge, 'start'),
          eq(alertFiring.status, 'fired'),
          lte(alertFiring.at, f.t.timestamp),
          notExists(
            db
              .select({ one: sql`1` })
              .from(ends)
              .where(and(mine(ends), eq(ends.edge, 'end'), gte(ends.at, alertFiring.at))),
          ),
        ),
      )
      .limit(1);
    return open !== undefined;
  }
  if (start?.status === 'late') return true;
  const since = start?.at ?? beganAt(f) ?? f.t.timestamp;
  const [ended] = await db
    .select({ id: alertFiring.id })
    .from(alertFiring)
    .where(and(mine(alertFiring), eq(alertFiring.edge, 'end'), gte(alertFiring.at, since)))
    .limit(1);
  return ended !== undefined;
}
