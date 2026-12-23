// The queue between the gateway and the engine: the route puts a batch in and answers, the intake
// job takes the batches out in the order they came.

import type { IngestBatch } from '@routly/contract';
import { asc, eq, isNotNull, isNull, lt, sql } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { deleteInBites } from '../../db/bites.js';
import { changed, db } from '../../db/client.js';
import { acrossOrgs, withOrg } from '../../db/org.js';
import { batchQueue } from '../../db/schema.js';
import { failed, log } from '../../infra/log.js';
import { jobs } from '../../ports/index.js';
import { ingestBatch, type Owed, settleOwed } from './ingest.js';
import { splitByOrg, unitsOf } from './owners.js';

export const INTAKE = 'intake';

/**
 * Queues the batch, one row per organisation it speaks of, and asks for a run of the intake job.
 * Once this returns the batch is kept. The answer is the last row's place in the queue, or 0 when
 * no part of the batch belonged to any organisation.
 */
export async function queueBatch(batch: IngestBatch): Promise<{ seq: number }> {
  const parts = [...(await splitByOrg(batch))].map(([orgId, part]) => ({
    orgId,
    batch: part,
    units: unitsOf(part),
  }));
  if (!parts.length) return { seq: 0 };
  /// One statement, so a batch is either queued for every organisation or for none.
  const rows = await acrossOrgs(() =>
    db.insert(batchQueue).values(parts).returning({ seq: batchQueue.seq }),
  );
  const row = rows.at(-1);
  if (!row) throw new Error('the queue took no row');
  jobs()
    .run(INTAKE)
    .catch((err: unknown) => failed('intake not run', err));
  return { seq: row.seq };
}

/// Doubling from the job's own tick up to a ceiling, so a database that is away for a while is
/// waited out rather than taken for a bad batch.
const waitAfter = (tries: number): number =>
  Math.min(limits.intake.longestWait, limits.intake.every * 2 ** (tries - 1));

type Head = {
  seq: number;
  orgId: string;
  units: string[];
  tries: number;
  retryAt: Date | null;
  owed: unknown;
};

/**
 * The first batch that may go now. Two batches of one unit applied out of order would hand the
 * engine its road backwards, so a batch waiting for its next try holds back every batch behind it
 * that shares a unit with it, and those hold back the ones that share a unit with them.
 */
function firstReady(heads: Head[], now: number): Head | undefined {
  const held = new Set<string>();
  for (const head of heads) {
    const waits = head.retryAt !== null && head.retryAt.getTime() > now;
    if (!waits && !head.units.some((unit) => held.has(unit))) return head;
    for (const unit of head.units) held.add(unit);
  }
  return undefined;
}

/// The row keeps the organisation the batch was queued for, and the job runs for none.
function tryOnce(head: Head): Promise<void> {
  return withOrg(head.orgId, () => applyHead(head));
}

async function applyHead(head: Head): Promise<void> {
  if (head.owed) return settleOwed(head.owed as Owed);
  const [row] = await db
    .select({ batch: batchQueue.batch })
    .from(batchQueue)
    .where(eq(batchQueue.seq, head.seq));
  if (!row) return;
  const done = await ingestBatch(row.batch as IngestBatch, head.seq);
  /// Not an error: a camera reports before anyone fits it to a vehicle, and these lines are what
  /// lets the installer see it working.
  if (done.unknownIdents.length) log.info({ idents: done.unknownIdents }, 'idents with no vehicle');
}

/**
 * Applies the queued batches oldest first, one at a time, and says how many went in. A batch that
 * fails waits, with the batches of its units behind it, until it has failed often enough to be set
 * aside. Stops between two batches once `signal` is aborted.
 */
// note: one process drains the queue; a second worker would need the rows claimed with
// FOR UPDATE SKIP LOCKED. The scan reads the first FS_INTAKE_SCAN rows, so past that many held
// batches the ones behind wait for the next run.
export async function drainQueue(signal?: AbortSignal): Promise<number> {
  let applied = 0;
  while (!signal?.aborted) {
    const heads = await db
      .select({
        seq: batchQueue.seq,
        orgId: batchQueue.orgId,
        units: batchQueue.units,
        tries: batchQueue.tries,
        retryAt: batchQueue.retryAt,
        owed: batchQueue.owed,
      })
      .from(batchQueue)
      .where(isNull(batchQueue.failedAt))
      .orderBy(asc(batchQueue.seq))
      .limit(limits.intake.scan);
    const next = firstReady(heads, Date.now());
    if (!next) break;

    /// Counted before the try, so a batch that takes the process down with it is set aside too
    /// instead of being tried on every start.
    const tries = next.tries + 1;
    const setAside = tries >= limits.intake.mostTries;
    await db.update(batchQueue).set({ tries }).where(eq(batchQueue.seq, next.seq));
    try {
      await tryOnce(next);
    } catch (err) {
      await db
        .update(batchQueue)
        .set({
          error: err instanceof Error ? err.message : String(err),
          failedAt: setAside ? new Date() : null,
          retryAt: new Date(Date.now() + waitAfter(tries)),
        })
        .where(eq(batchQueue.seq, next.seq));
      failed(setAside ? 'batch set aside' : 'batch failed', err, { seq: next.seq, tries });
      continue;
    }
    await db.delete(batchQueue).where(eq(batchQueue.seq, next.seq));
    applied += 1;
  }
  return applied;
}

/** Deletes the batches set aside before `cut`, and says how many. */
export function dropSetAside(cut: Date): Promise<number> {
  return deleteInBites(
    (bite) => sql`
      delete from ${batchQueue} where ${batchQueue.seq} in (
        select seq from ${batchQueue} where ${lt(batchQueue.failedAt, cut)} limit ${bite}
      )`,
  );
}

/**
 * Puts the batches set aside back in the queue with their tries forgotten, and says how many. They
 * keep their place, so each goes ahead of anything its units sent since.
 */
export async function retrySetAside(): Promise<number> {
  return changed(
    await db
      .update(batchQueue)
      .set({ failedAt: null, retryAt: null, tries: 0, error: null })
      .where(isNotNull(batchQueue.failedAt)),
  );
}
