// The queue between the gateway and the engine: the route puts a batch in and answers, the intake
// job takes the batches out in the order they came.

import type { IngestBatch } from '@routly/contract';
import { and, asc, eq, isNotNull, isNull, lt, sql } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { deleteInBites } from '../../db/bites.js';
import { changed, db } from '../../db/client.js';
import { acrossOrgs, withOrg } from '../../db/org.js';
import { batchQueue, organization } from '../../db/schema.js';
import { failed, log } from '../../infra/log.js';
import { jobs } from '../../ports/index.js';
import { ingestBatch, type Owed, settleOwed } from './ingest.js';
import { DeletedOrganization, liveOrganizations, splitByOrg, unitsOf } from './owners.js';

export { DeletedOrganization } from './owners.js';

export const INTAKE = 'intake';

/// Resolved when a batch is queued, then replaced, so a drain that took it before reading the queue
/// also learns of a batch that arrived while it read.
let announceArrival = () => {};
let arrival = nextArrival();

function nextArrival(): Promise<void> {
  return new Promise((resolve) => {
    announceArrival = () => {
      arrival = nextArrival();
      resolve();
    };
  });
}

/**
 * Queues the batch, one row per organisation it speaks of, and asks for a run of the intake job.
 * Once this returns the batch is kept. The answer is the last row's place in the queue, or 0 when
 * no part of the batch belonged to any organisation.
 */
export async function queueBatch(batch: IngestBatch): Promise<{ seq: number }> {
  const owned = [...(await splitByOrg(batch))].map(([orgId, part]) => ({
    orgId,
    batch: part,
    units: unitsOf(part),
  }));
  const live = await liveOrganizations(owned.map((part) => part.orgId));
  const parts = owned.filter((part) => live.has(part.orgId));
  if (!parts.length) {
    if (owned.length) throw new DeletedOrganization('organization is deleted');
    return { seq: 0 };
  }
  /// One statement, so a batch is either queued for every organisation or for none.
  const rows = await acrossOrgs(() =>
    db.insert(batchQueue).values(parts).returning({ seq: batchQueue.seq }),
  );
  const row = rows.at(-1);
  if (!row) throw new Error('the queue took no row');
  announceArrival();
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

/** A unit is distinct in each organisation, while every batch here is read across them. */
const unitKeys = (head: Head) => head.units.map((unit) => `${head.orgId}\0${unit}`);

/**
 * The batches that may go now, without two of them sharing a unit. Two batches of one unit applied
 * out of order would hand the engine its road backwards, so a batch waiting for its next try, or
 * already running, holds back every batch behind it that shares a unit with it, and those hold
 * back the ones that share a unit with them.
 */
function readyHeads(heads: Head[], now: number, held: Set<string>, room: number): Head[] {
  const ready: Head[] = [];
  for (const head of heads) {
    const keys = unitKeys(head);
    const waits = head.retryAt !== null && head.retryAt.getTime() > now;
    if (ready.length < room && !waits && !keys.some((unit) => held.has(unit))) ready.push(head);
    for (const unit of keys) held.add(unit);
  }
  return ready;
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

/** Applies one batch in its organisation and returns whether it left the queue. */
async function runHead(head: Head): Promise<boolean> {
  return withOrg(head.orgId, async () => {
    /// Counted before the try, so a batch that takes the process down with it is set aside too
    /// instead of being tried on every start.
    const tries = head.tries + 1;
    const setAside = tries >= limits.intake.mostTries;
    /// A stale scan must not apply and count a completed queue row again. An unsuccessful claim
    /// belongs to an active earlier attempt or a row already gone; neither needs another delete.
    const claimed = await db
      .update(batchQueue)
      .set({ tries })
      .where(and(eq(batchQueue.seq, head.seq), eq(batchQueue.tries, head.tries)))
      .returning({ seq: batchQueue.seq });
    if (!claimed.length) return false;
    try {
      await applyHead(head);
    } catch (err) {
      await db
        .update(batchQueue)
        .set({
          error: err instanceof Error ? err.message : String(err),
          failedAt: setAside ? new Date() : null,
          retryAt: new Date(Date.now() + waitAfter(tries)),
        })
        .where(eq(batchQueue.seq, head.seq));
      failed(setAside ? 'batch set aside' : 'batch failed', err, { seq: head.seq, tries });
      return false;
    }
    await db.delete(batchQueue).where(eq(batchQueue.seq, head.seq));
    return true;
  });
}

/**
 * Applies up to `FS_INTAKE_AT_ONCE` batches that share no unit, and says how many went in. A batch
 * that fails waits, with the batches of its units behind it, until it has failed often enough to
 * be set aside. A batch queued meanwhile starts as soon as a place is free and no earlier batch
 * holds its units. Stops starting batches once `signal` is aborted and waits for the ones under way.
 */
// note: one process drains the queue; a second worker would need the rows claimed with
// FOR UPDATE SKIP LOCKED. The scan reads the first FS_INTAKE_SCAN rows, so past that many held
// batches the ones behind wait for the next run.
export async function drainQueue(signal?: AbortSignal): Promise<number> {
  let applied = 0;
  const active = new Map<number, { head: Head; done: Promise<void> }>();
  try {
    while (!signal?.aborted || active.size) {
      const arrived = arrival;
      if (!signal?.aborted) {
        const heads = await acrossOrgs(() =>
          db
            .select({
              seq: batchQueue.seq,
              orgId: batchQueue.orgId,
              units: batchQueue.units,
              tries: batchQueue.tries,
              retryAt: batchQueue.retryAt,
              owed: batchQueue.owed,
            })
            .from(batchQueue)
            .innerJoin(organization, eq(organization.id, batchQueue.orgId))
            .where(and(isNull(batchQueue.failedAt), isNull(organization.deletedAt)))
            .orderBy(asc(batchQueue.seq))
            .limit(limits.intake.scan),
        );
        const held = new Set<string>();
        for (const run of active.values()) for (const key of unitKeys(run.head)) held.add(key);
        /// Uploads-only batches have no unit keys, so active seqs must also stay out of the scan.
        const candidates = heads.filter((head) => !active.has(head.seq));
        const ready = readyHeads(candidates, Date.now(), held, limits.intake.atOnce - active.size);
        for (const head of ready) {
          const done = runHead(head)
            .then((appliedOne) => {
              if (appliedOne) applied += 1;
            })
            .finally(() => active.delete(head.seq));
          active.set(head.seq, { head, done });
        }
      }
      if (!active.size) break;
      const wakes = [...active.values()].map((run) => run.done);
      /// With no place free, or none to be given, an arrival changes nothing.
      if (!signal?.aborted && active.size < limits.intake.atOnce) wakes.push(arrived);
      await Promise.race(wakes);
    }
    return applied;
  } catch (error) {
    /// A rejected run must not leave its siblings unattended: another drain would select their
    /// rows again and exceed the connection bound. Later failures do not hide the first one.
    await Promise.allSettled([...active.values()].map((run) => run.done));
    throw error;
  }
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
