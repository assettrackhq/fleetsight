// The heard thread's reads: every stored message stamped in time, a fix or not, and where the unit's
// closed sensor alerts and its last message stand.
import { and, asc, desc, eq, gt, gte, lt, lte, sql } from 'drizzle-orm';
import type { TelemetryRow } from 'fleet-telematics-engine';
import { limits } from '../../config/limits.js';
import { columns, db, rowsOf } from '../../db/client.js';
import { interval, telemetry } from '../../db/schema.js';
import { toRow } from './jobContext.js';

/// A message stamped further ahead of its own receipt than a clock may run. Judged against the time
/// it arrived, so it stays wrong once this server's clock passes its stamp. Older messages have no such time.
export const stampedInTime = sql`(${telemetry.receivedAt} is null or ${telemetry.at} <= ${telemetry.receivedAt} + make_interval(secs => ${limits.units.fixAhead / 1000}))`;

/// The heard thread's read: every stored message, with a fix or without, up to `until` when given.
export const storedMessages = {
  async chunk(
    ident: string,
    from: Date,
    after: boolean,
    most: number,
    until?: Date,
  ): Promise<TelemetryRow[]> {
    return (
      await db
        .select(columns(telemetry))
        .from(telemetry)
        .where(
          and(
            eq(telemetry.ident, ident),
            after ? gt(telemetry.at, from) : gte(telemetry.at, from),
            until ? lte(telemetry.at, until) : undefined,
            stampedInTime,
          ),
        )
        .orderBy(asc(telemetry.at))
        .limit(most)
    ).map(toRow);
  },

  /// The newest stored messages before `at`, newest first, at most `most`.
  async before(ident: string, at: Date, most: number): Promise<TelemetryRow[]> {
    return (
      await db
        .select(columns(telemetry))
        .from(telemetry)
        .where(and(eq(telemetry.ident, ident), lt(telemetry.at, at), stampedInTime))
        .orderBy(desc(telemetry.at))
        .limit(most)
    ).map(toRow);
  },
};

export type AlertEndScope = { vehicleId: string; types: string[]; since: Date };

/// The newest closed interval end per unit and alert type, in one query for the units' heard
/// alerts, keeping only ends at or after each unit's lower bound.
export async function closedAlertEnds(
  scopes: AlertEndScope[],
): Promise<Map<string, Map<string, Date>>> {
  const wanted = scopes.flatMap((scope) =>
    [...new Set(scope.types)].map((type) => ({
      vehicleId: scope.vehicleId,
      type,
      since: scope.since,
    })),
  );
  if (wanted.length === 0) return new Map();
  const values = sql.join(
    wanted.map(
      (one) =>
        sql`(${one.vehicleId}::text, ${one.type}::text, ${one.since.toISOString()}::timestamptz)`,
    ),
    sql`, `,
  );
  const rows = await rowsOf<{ vehicle_id: string; type: string; latest_end: Date | string }>(sql`
    select i.vehicle_id, i.type, max(i.end) as latest_end
    from (values ${values}) as wanted(vehicle_id, type, since)
    join ${interval} i
      on i.vehicle_id = wanted.vehicle_id
      and i.type = wanted.type
      and i.end >= wanted.since
    group by i.vehicle_id, i.type`);
  const out = new Map<string, Map<string, Date>>();
  for (const row of rows) {
    let byType = out.get(row.vehicle_id);
    if (!byType) {
      byType = new Map();
      out.set(row.vehicle_id, byType);
    }
    byType.set(row.type, new Date(row.latest_end));
  }
  return out;
}

/// The last message of any kind before a moment, or at it when `inclusive`.
export async function lastMessageBefore(
  ident: string,
  at: Date,
  inclusive = false,
): Promise<Date | undefined> {
  const rows = await rowsOf<{ at: Date | string }>(sql`
    select recent.at from (
      select ${telemetry.at} as at, ${stampedInTime} as in_time
      from ${telemetry}
      where ${telemetry.ident} = ${ident}
        ${inclusive ? sql`and ${telemetry.at} <= ${at}` : sql`and ${telemetry.at} < ${at}`}
      order by ${telemetry.at} desc
      limit ${limits.units.inTimeLookback}
    ) recent
    where recent.in_time
    order by recent.at desc
    limit 1`);
  const row = rows[0];
  return row?.at === undefined ? undefined : new Date(row.at);
}
