// Positions, sensor changes and queued batches past the install's retention days.
import type { IngestBatch } from '@routly/contract';
import { and, inArray, isNotNull, lt, or, sql } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { deleteInBites } from '../../db/bites.js';
import { db } from '../../db/client.js';
import { batchQueue, organization, sensorChange, telemetry } from '../../db/schema.js';
import { dropFiles } from './ingestRows.js';

export async function dropPositionsBefore(cut: Date): Promise<number> {
  // By ctid: the bite is found through the BRIN on `at`, and joining it back on (ident, at) left
  // the planner a hash join over every row of telemetry, once per bite.
  // Connectivity reads the last message before a silence to find its end. Keep only the newest
  // message before the cut, as below for a sensor's last change, so a longer outage still has it.
  const positions = await deleteInBites(
    (bite) => sql`
      delete from ${telemetry}
      where ctid = any(array(
        select t.ctid from ${telemetry} t
        where t.at < ${cut}
          and t.at < (
            select max(kept.at) from ${telemetry} kept
            where kept.ident = t.ident and kept.at < ${cut}
          )
        limit ${bite}
      ))`,
  );
  // The last change before the cut stays: it is the value the first kept message reads. Only rows
  // before the cut can be older than that last change, so the walk never leaves them.
  await deleteInBites(
    (bite) => sql`
      delete from ${sensorChange}
      where (${sensorChange.ident}, ${sensorChange.key}, ${sensorChange.at}) in (
        select c.ident, c.key, c.at from ${sensorChange} c
        where c.at < ${cut}
          and c.at < (
            select max(s.at) from ${sensorChange} s
            where s.ident = c.ident and s.key = c.key and s.at < ${cut}
          )
        limit ${bite}
      )`,
  );
  return positions;
}

/**
 * Deletes the batches set aside before `cut` and those received before it that wait for the restore
 * of a deleted organisation, with the files of their clips, and says how many.
 */
export async function dropSetAside(cut: Date): Promise<number> {
  const deleted = db
    .select({ id: organization.id })
    .from(organization)
    .where(isNotNull(organization.deletedAt));
  const past = or(
    lt(batchQueue.failedAt, cut),
    and(lt(batchQueue.receivedAt, cut), inArray(batchQueue.orgId, deleted)),
  );
  const bite = limits.retention.batch;
  let dropped = 0;
  for (;;) {
    const rows = await db
      .delete(batchQueue)
      .where(
        inArray(
          batchQueue.seq,
          db.select({ seq: batchQueue.seq }).from(batchQueue).where(past).limit(bite),
        ),
      )
      .returning({ media: sql<IngestBatch['media'] | null>`${batchQueue.batch} -> 'media'` });
    await dropFiles(rows.flatMap((row) => (row.media ?? []).map((clip) => clip.storageKey)));
    dropped += rows.length;
    if (rows.length < bite) return dropped;
  }
}
