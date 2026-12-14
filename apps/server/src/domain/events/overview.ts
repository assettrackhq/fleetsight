// The fleet in one screen: every vehicle, what needs looking at, and every stored event by type.
import { asc, count, desc, eq } from 'drizzle-orm';
import { columns, db } from '../../db/client.js';
import { event, vehicle } from '../../db/schema.js';
import { vehicleAnswer } from '../fleet/index.js';
import { needsAttention } from './attention.js';

export async function overview() {
  const fleet = await db
    .select(columns(vehicle))
    .from(vehicle)
    .orderBy(asc(vehicle.name), asc(vehicle.id));
  const byType = await db
    .select({ type: event.type, n: count() })
    .from(event)
    .groupBy(event.type)
    .orderBy(desc(count()));
  const unreviewed =
    (await db.select({ n: count() }).from(event).where(eq(event.reviewStatus, 'new')))[0]?.n ?? 0;

  return {
    vehicles: fleet.map(vehicleAnswer),
    needsAttention: needsAttention(fleet),
    byType,
    unreviewed,
    total: byType.reduce((sum, row) => sum + row.n, 0),
  };
}
