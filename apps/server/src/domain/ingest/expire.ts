// Positions, sensor changes and queued batches past the install's retention days.
import type { IngestBatch } from '@routly/contract';
import { and, eq, inArray, isNotNull, lt, or, sql } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { deleteInBites } from '../../db/bites.js';
import { db } from '../../db/client.js';
import { acrossOrgs, currentOrg } from '../../db/org.js';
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
  // The last carried report before the cut stays, including when an unchanged report confirmed an
  // earlier change after its original telemetry. Older confirmed changes expire when a real change
  // supersedes them, so the stored report time does not extend retention indefinitely.
  await deleteInBites(
    (bite) => sql`
      delete from ${sensorChange}
      where (${sensorChange.ident}, ${sensorChange.key}, ${sensorChange.at}) in (
        select c.ident, c.key, c.at from ${sensorChange} c
        where c.at < ${cut}
          and greatest(c.at, c.confirmed_at) < (
            select max(greatest(s.at, s.confirmed_at)) from ${sensorChange} s
            where s.ident = c.ident and s.key = c.key and s.at < ${cut}
          )
        limit ${bite}
      )`,
  );
  return positions;
}

/// The keys a batch still in the queue names: a camera that sends a clip again lands on the same one.
/// Asked before the media rows are, because a batch leaves the queue only once its rows are in.
async function stillQueued(keys: string[]): Promise<Set<string>> {
  if (!keys.length) return new Set();
  const { rows } = (await acrossOrgs(() =>
    db.execute(sql`
      select distinct clip ->> 'storageKey' as key
      from ${batchQueue}, jsonb_array_elements(${batchQueue.batch} -> 'media') clip
      where clip ->> 'storageKey' in (select jsonb_array_elements_text(${JSON.stringify(keys)}::jsonb))`),
  )) as unknown as { rows: { key: string }[] };
  return new Set(rows.map((row) => row.key));
}

/**
 * Deletes the batches set aside before `cut` and those received before it that wait for the restore
 * of a deleted organisation, with the files of their clips, and says how many.
 */
export async function dropSetAside(cut: Date): Promise<number> {
  const bite = limits.retention.batch;
  let dropped = 0;
  for (;;) {
    const rows = await db.transaction(async (tx) => {
      /// Held until the batches are gone: a restore waits for them, or has committed and keeps them.
      const [deleted] = await acrossOrgs(() =>
        tx
          .select({ id: organization.id })
          .from(organization)
          .where(and(eq(organization.id, currentOrg()), isNotNull(organization.deletedAt)))
          .for('share'),
      );
      const past = or(
        lt(batchQueue.failedAt, cut),
        deleted && and(eq(batchQueue.orgId, deleted.id), lt(batchQueue.receivedAt, cut)),
      );
      return await tx
        .delete(batchQueue)
        .where(
          inArray(
            batchQueue.seq,
            tx.select({ seq: batchQueue.seq }).from(batchQueue).where(past).limit(bite),
          ),
        )
        .returning({ media: sql<IngestBatch['media'] | null>`${batchQueue.batch} -> 'media'` });
    });
    const keys = rows.flatMap((row) => (row.media ?? []).map((clip) => clip.storageKey));
    const waiting = await stillQueued(keys);
    await dropFiles(keys.filter((key) => !waiting.has(key)));
    dropped += rows.length;
    if (rows.length < bite) return dropped;
  }
}
