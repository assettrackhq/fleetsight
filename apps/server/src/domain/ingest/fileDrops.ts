// Files without a live owner: the deletion survives the database commit and a process stop.
import { asc, eq, inArray, type SQL, sql } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { db } from '../../db/client.js';
import { acrossOrgs, currentOrg } from '../../db/org.js';
import { batchQueue, media, pendingFileDrop } from '../../db/schema.js';
import { failed } from '../../infra/log.js';
import { media as storage } from '../../ports/index.js';

const wanted = (keys: string[]): SQL =>
  sql`(select jsonb_array_elements_text(${JSON.stringify(keys)}::jsonb))`;

/** Remembers keys before their owner disappears. Called in that owner's transaction. */
export async function keepFileDrops(keys: string[]): Promise<void> {
  const unique = [...new Set(keys)];
  if (unique.length === 0) return;
  await db.execute(sql`
    insert into ${pendingFileDrop} (org_id, storage_key)
    select ${currentOrg()}, key from jsonb_array_elements_text(${JSON.stringify(unique)}::jsonb) key
    on conflict do nothing`);
}

async function kept(keys: string[]): Promise<Set<string>> {
  if (keys.length === 0) return new Set();
  return new Set(
    (
      await acrossOrgs(() =>
        db
          .select({ key: media.storageKey })
          .from(media)
          .where(inArray(media.storageKey, wanted(keys))),
      )
    ).map((row) => row.key),
  );
}

async function waiting(keys: string[]): Promise<Set<string>> {
  if (keys.length === 0) return new Set();
  const { rows } = (await acrossOrgs(() =>
    db.execute(sql`
      select distinct clip ->> 'storageKey' as key
      from ${batchQueue}, jsonb_array_elements(${batchQueue.batch} -> 'media') clip
      where clip ->> 'storageKey' in ${wanted(keys)}`),
  )) as unknown as { rows: { key: string }[] };
  return new Set(rows.map((row) => row.key));
}

async function removeAvailable(keys: string[]): Promise<number> {
  const live = await kept(keys);
  // A newly claimed key supersedes the old removal intent; every pass looks again before unlinking.
  const claimed = keys.filter((key) => live.has(key));
  if (claimed.length > 0)
    await db.delete(pendingFileDrop).where(inArray(pendingFileDrop.storageKey, wanted(claimed)));
  await keepFileDrops(keys.filter((key) => !live.has(key)));
  const queued = await waiting(keys);
  let dropped = 0;
  for (const key of [...new Set(keys)]) {
    if (live.has(key) || queued.has(key)) continue;
    try {
      // Recheck on every pass: a row or redelivery may have claimed this key since the last attempt.
      await storage().remove(key);
      await db.delete(pendingFileDrop).where(eq(pendingFileDrop.storageKey, key));
      dropped += 1;
    } catch (err) {
      failed('dropping a file without a live owner', err, { key });
    }
  }
  return dropped;
}

/** Removes unused files; a refused removal remains queued for a later retention pass. */
export async function dropFiles(keys: string[]): Promise<void> {
  if (keys.length > 0) await removeAvailable(keys);
}

/** Retries committed file deletions. Reads only this organisation's pending keys. */
export async function retryFileDrops(): Promise<number> {
  const due = await db
    .select({ key: pendingFileDrop.storageKey })
    .from(pendingFileDrop)
    .orderBy(asc(pendingFileDrop.askedAt))
    .limit(limits.retention.batch);
  return await removeAvailable(due.map((row) => row.key));
}
