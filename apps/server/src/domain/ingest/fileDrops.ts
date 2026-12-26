// Files without a live owner: the deletion survives the database commit and a process stop.
import { and, asc, desc, eq, gt, inArray, lt, lte, or, type SQL, sql } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { db } from '../../db/client.js';
import { acrossOrgs, currentOrg } from '../../db/org.js';
import { batchQueue, media, pendingFileDrop } from '../../db/schema.js';
import { failed } from '../../infra/log.js';
import { deps, media as storage } from '../../ports/index.js';

const wanted = (keys: string[]): SQL =>
  sql`(select jsonb_array_elements_text(${JSON.stringify(keys)}::jsonb))`;

/**
 * Holds a key's writers behind this transaction, so a committed claim either precedes the deletion
 * check or follows the removal transaction. One statement takes every lock in a stable order.
 * PGlite neither offers advisory locks nor a second connection, so its transaction is the fence.
 */
export async function lockFiles(keys: string[]): Promise<void> {
  const unique = [...new Set(keys)].sort();
  if (unique.length === 0 || deps().database.singleConnection) return;
  await db.execute(sql`
    select pg_advisory_xact_lock(hashtextextended('file-drop:' || key, 0))
    from jsonb_array_elements_text(${JSON.stringify(unique)}::jsonb) key order by key`);
}

/** Claims these files in the surrounding transaction and retires removal intents written before it. */
export async function claimFiles(keys: string[]): Promise<void> {
  const unique = [...new Set(keys)];
  if (unique.length === 0) return;
  await lockFiles(unique);
  await db.delete(pendingFileDrop).where(inArray(pendingFileDrop.storageKey, wanted(unique)));
}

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

type Page = { at: Date; key: string };

async function nextPage(after: Page | undefined, end: Page): Promise<Page[]> {
  return db
    .select({ at: pendingFileDrop.askedAt, key: pendingFileDrop.storageKey })
    .from(pendingFileDrop)
    .where(
      and(
        after
          ? or(
              gt(pendingFileDrop.askedAt, after.at),
              and(eq(pendingFileDrop.askedAt, after.at), gt(pendingFileDrop.storageKey, after.key)),
            )
          : undefined,
        or(
          lt(pendingFileDrop.askedAt, end.at),
          and(eq(pendingFileDrop.askedAt, end.at), lte(pendingFileDrop.storageKey, end.key)),
        ),
      ),
    )
    .orderBy(asc(pendingFileDrop.askedAt), asc(pendingFileDrop.storageKey))
    .limit(limits.retention.batch);
}

async function removeAvailable(
  keys: string[],
): Promise<{ dropped: number; failures: Map<string, Date> }> {
  let dropped = 0;
  const failures = new Map<string, Date>();
  for (const key of [...new Set(keys)]) {
    let removed = false;
    try {
      removed = await db.transaction(async () => {
        await lockFiles([key]);
        const [pending] = await db
          .select({ key: pendingFileDrop.storageKey })
          .from(pendingFileDrop)
          .where(eq(pendingFileDrop.storageKey, key));
        /// A committed claim retires the intent even if its key was already chosen for this pass.
        if (!pending) return false;
        if ((await kept([key])).has(key)) {
          await db.delete(pendingFileDrop).where(eq(pendingFileDrop.storageKey, key));
          return false;
        }
        if ((await waiting([key])).has(key)) return false;
        await storage().remove(key);
        await db.delete(pendingFileDrop).where(eq(pendingFileDrop.storageKey, key));
        return true;
      });
      if (removed) dropped += 1;
    } catch (err) {
      /// The database updates successful, queued and refused removals to the same value, so this
      /// pass cannot keep reselecting an old range moved beyond its captured upper boundary.
      const [rotated] = await db
        .update(pendingFileDrop)
        .set({ askedAt: sql`now()` })
        .where(eq(pendingFileDrop.storageKey, key))
        .returning({ at: pendingFileDrop.askedAt });
      if (rotated) failures.set(key, rotated.at);
      failed('dropping a file without a live owner', err, { key });
    } finally {
      if (!removed && !failures.has(key))
        // Queued keys return after the retained newer keys without spending the retry budget.
        await db
          .update(pendingFileDrop)
          .set({ askedAt: sql`now()` })
          .where(eq(pendingFileDrop.storageKey, key));
    }
  }
  return { dropped, failures };
}

/** Removes unused files; a refused removal remains queued for a later retention pass. */
export async function dropFiles(keys: string[]): Promise<void> {
  await keepFileDrops(keys);
  if (keys.length > 0) await removeAvailable(keys);
}

/**
 * Retries every key present when this pass begins. Attempted keys move behind the retained newer
 * ones, so the bounded page does not starve them. New arrivals belong to the next retention pass.
 */
export async function retryFileDrops(): Promise<number> {
  const [last] = await db
    .select({ at: pendingFileDrop.askedAt, key: pendingFileDrop.storageKey })
    .from(pendingFileDrop)
    .orderBy(desc(pendingFileDrop.askedAt), desc(pendingFileDrop.storageKey))
    .limit(1);
  if (!last) return 0;
  let dropped = 0;
  let after: Page | undefined;
  const failures = new Map<string, Date>();
  for (;;) {
    const due = await nextPage(after, last);
    const next = due.at(-1);
    if (!next) return dropped;
    const attempted = await removeAvailable(due.map((row) => row.key));
    dropped += attempted.dropped;
    for (const [key, at] of attempted.failures) {
      const previous = failures.get(key);
      // Positive database-clock skew puts a failed key just beyond the captured boundary. Still
      // charge the attempt, then let the next pass retry it instead of spinning until real time.
      if (previous && previous.getTime() < at.getTime()) failures.delete(key);
      else failures.set(key, at);
    }
    if (failures.size > limits.retention.batch) return dropped;
    after = next;
  }
}
