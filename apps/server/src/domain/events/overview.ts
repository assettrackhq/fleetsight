// The fleet in one screen: every vehicle, what needs looking at, and the recent events by type.
import { and, asc, count, desc, eq, gte } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { columns, db } from '../../db/client.js';
import { event, vehicle } from '../../db/schema.js';
import { vehicleAnswer } from '../fleet/index.js';
import { needsAttention } from './attention.js';

export async function overview() {
  const since = new Date(Date.now() - limits.console.defaultWindow);
  const fleet = await db
    .select(columns(vehicle))
    .from(vehicle)
    .orderBy(asc(vehicle.name), asc(vehicle.id));
  const byType = await db
    .select({ type: event.type, n: count() })
    .from(event)
    .where(gte(event.occurredAt, since))
    .groupBy(event.type)
    .orderBy(desc(count()));
  const unreviewed =
    (
      await db
        .select({ n: count() })
        .from(event)
        .where(and(gte(event.occurredAt, since), eq(event.reviewStatus, 'new')))
    )[0]?.n ?? 0;

  return {
    vehicles: fleet.map(vehicleAnswer),
    needsAttention: needsAttention(fleet),
    byType,
    unreviewed,
    total: byType.reduce((sum, row) => sum + row.n, 0),
    since,
  };
}
