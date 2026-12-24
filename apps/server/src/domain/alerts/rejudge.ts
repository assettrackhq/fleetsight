// What a recompute derives again for fixes the live feed already judged while the recompute waited
// to begin: written, so the firings list shows it, but not acted on a second time.
import { type AnyColumn, and, eq, gte, lte, notExists, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { type Judged, judgedAt } from '../../adapters/engine/index.js';
import { db } from '../../db/client.js';
import { type AlertRow, alertFiring, telemetry } from '../../db/schema.js';
import { beganAt, type Firing } from './fire.js';

/**
 * Whether a recompute's firing repeats what the live feed judged while it waited. A start at a fix
 * the live feed judged was judged there, whatever moment the recompute finds for it. A fix received
 * while the recompute waited is different: its source arrived beyond the live cursor, so its start
 * still gets the other repeat checks. Another start while a start the live feed acted on as the row
 * waited is still open is that episode found again. An end acts only when it closes a start that was
 * not passed over as judged and has no end since, so the live feed's open start is closed once and a
 * closed one is not closed again. A start the live feed acted on whose episode the recompute puts
 * puts earlier, or ends at a fix the live feed judged, stays open in the firings list. An end of a
 * late start that pulled nothing is passed over as that start was; one of a late start that pulled
 * goes on to the other checks, so its clip is pulled too.
 */
export async function judgedLive(
  row: Pick<AlertRow, 'id'>,
  f: Firing,
  start: { status: string; at: Date; pulled: boolean } | undefined,
  judged: Judged,
): Promise<boolean> {
  const mine = (t: { alertId: AnyColumn; vehicleId: AnyColumn; trigger: AnyColumn }) =>
    and(
      eq(t.alertId, row.id),
      eq(t.vehicleId, f.t.vehicleId),
      f.place?.zoneId ? sql`${t.trigger} ->> 'zoneId' = ${f.place.zoneId}` : undefined,
    );
  if (f.edge === 'start' && judgedAt(judged, f.t.timestamp)) {
    if (f.origin?.kind !== 'transition') return true;
    /// A point that arrived beyond the row's live cursor is still news, not what the feed judged.
    const [arrived] = await db
      .select({ at: telemetry.receivedAt })
      .from(telemetry)
      .where(
        and(
          eq(telemetry.ident, f.t.vehicleId),
          eq(telemetry.at, f.t.timestamp),
          gte(telemetry.receivedAt, judged.to),
        ),
      )
      .limit(1);
    if (!arrived) return true;
  }
  if (f.edge === 'start') {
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
          judged.from ? gte(alertFiring.at, judged.from) : undefined,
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
  if (start?.status === 'late' && !start.pulled) return true;
  const since = start?.at ?? beganAt(f) ?? f.t.timestamp;
  const [ended] = await db
    .select({ id: alertFiring.id })
    .from(alertFiring)
    .where(and(mine(alertFiring), eq(alertFiring.edge, 'end'), gte(alertFiring.at, since)))
    .limit(1);
  return ended !== undefined;
}
