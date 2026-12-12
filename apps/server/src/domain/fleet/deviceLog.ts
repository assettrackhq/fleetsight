// A unit's device log as people and agents read it, and its retention.
import type { DeviceLogEntry } from '@fleetsight-core/contract';
import { and, count, desc, eq, gte, lt, lte, type SQL, sql } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { changed, db } from '../../db/client.js';
import { deviceLog } from '../../db/schema.js';
import { findUnit } from './vehicles.js';

export interface LogWindow {
  from?: Date;
  to?: Date;
  offset: number;
  limit: number;
}

/** Newest first; null when there is no such unit. */
export async function readDeviceLog(
  vehicleId: string,
  { from, to, offset, limit }: LogWindow,
): Promise<{ rows: DeviceLogEntry[]; total: number } | null> {
  if (!(await findUnit(vehicleId))) return null;
  const clause = and(
    eq(deviceLog.vehicleId, vehicleId),
    ...([from && gte(deviceLog.at, from), to && lte(deviceLog.at, to)].filter(Boolean) as SQL[]),
  );
  const total = (await db.select({ n: count() }).from(deviceLog).where(clause))[0]?.n ?? 0;
  const rows = await db
    .select({
      at: deviceLog.at,
      event: deviceLog.event,
      reason: deviceLog.reason,
      detail: deviceLog.detail,
      command: deviceLog.command,
      rttMs: deviceLog.rttMs,
    })
    .from(deviceLog)
    .where(clause)
    .orderBy(desc(deviceLog.at))
    .limit(limit)
    .offset(offset);
  return { rows: rows.map((row) => ({ ...row, at: row.at.toISOString() })), total };
}

/// A bite at a time, like positions: a long outage's worth in one statement would hold the
/// writable connection for the whole delete.
export async function dropDeviceLogBefore(cut: Date): Promise<number> {
  const bite = limits.retention.batch;
  let dropped = 0;
  for (;;) {
    const n = changed(
      await db.execute(sql`
        delete from ${deviceLog} where ${deviceLog.id} in (
          select id from ${deviceLog} where ${lt(deviceLog.at, cut)} limit ${bite}
        )`),
    );
    dropped += n;
    if (n < bite) return dropped;
  }
}
