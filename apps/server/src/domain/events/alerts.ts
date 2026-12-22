// Which cards are still news to somebody a push has woken.
import { and, asc, eq, gt, isNotNull, sql } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { SECOND_MS } from '../../config/time.js';
import { db } from '../../db/client.js';
import { event, vehicle } from '../../db/schema.js';
import { groupsOf } from '../fleet/index.js';

export interface Alert {
  id: string;
  type: string;
  severity: number;
  occurredAt: Date;
  ingestedAt: Date;
  speedKmh: number | null;
  /// The unit's own name, or the camera's terminal id when no unit is fitted to it yet.
  unit: string;
  unitId: string | null;
  groups: string[];
}

/**
 * Cards that landed after `since`, oldest first. An alarm that was already old when it landed is
 * never picked up — a camera uploading a week of its card is not a week of news — and `since` is
 * never further back than `held`.
 */
export async function alertsSince(since: Date, now = new Date()): Promise<Alert[]> {
  const from = new Date(Math.max(since.getTime(), now.getTime() - limits.alerts.held));
  const rows = await db
    .select({
      id: event.id,
      type: event.type,
      severity: event.severity,
      occurredAt: event.occurredAt,
      ingestedAt: event.ingestedAt,
      speedKmh: event.speedKmh,
      unit: vehicle.name,
      unitId: event.vehicleId,
      ident: event.ident,
    })
    .from(event)
    .leftJoin(vehicle, eq(event.vehicleId, vehicle.id))
    .where(
      and(
        eq(event.onBoard, true),
        isNotNull(event.ingestedAt),
        gt(event.ingestedAt, from),
        sql`${event.occurredAt} >= ${event.ingestedAt} - make_interval(secs => ${limits.alerts.fresh / SECOND_MS})`,
      ),
    )
    .orderBy(asc(event.ingestedAt));
  const groups = await groupsOf([
    ...new Set(rows.flatMap((row) => (row.unitId ? [row.unitId] : []))),
  ]);
  return rows.map(({ ident, ...row }) => ({
    ...row,
    ingestedAt: row.ingestedAt ?? from,
    unit: row.unit || ident,
    groups: (row.unitId && groups.get(row.unitId)) || [],
  }));
}
