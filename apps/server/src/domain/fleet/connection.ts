// A camera the gateway said was connected and has not reported since: the gateway reports every
// connected camera at least once per session idle timeout, so its silence means the session or
// the gateway is gone, whether or not anybody said "offline".
import { and, eq, sql } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { db } from '../../db/client.js';
import { vehicle } from '../../db/schema.js';

/// Answers how many cameras it marked disconnected.
export async function closeQuietConnections(now = new Date()): Promise<number> {
  const before = new Date(
    now.getTime() - limits.connection.sessionIdle - limits.connection.reportGrace,
  ).toISOString();
  /// A row from before lastActiveAt was kept falls back to the last time the unit was heard at all.
  const heard = sql`coalesce(${vehicle.lastActiveAt}, ${vehicle.lastSeenAt})`;
  const closed = await db
    .update(vehicle)
    .set({ connected: false })
    .where(
      and(
        eq(vehicle.connected, true),
        sql`(${heard} is null or ${heard} < ${before}::timestamptz)`,
      ),
    )
    .returning({ id: vehicle.id });
  return closed.length;
}
