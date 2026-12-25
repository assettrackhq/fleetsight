// The queue between the gateway and the engine: the route puts a batch in and answers, the intake
// job takes the batches out in the order they came.

import type { IngestBatch } from '@routly/contract';
import {
  and,
  arrayContained,
  asc,
  eq,
  gt,
  isNotNull,
  isNull,
  lt,
  ne,
  not,
  or,
  sql,
} from 'drizzle-orm';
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
let retryWake: RetryWake | undefined;

function nextArrival(): Promise<void> {
  return new Promise((resolve) => {
    announceArrival = () => {
      arrival = nextArrival();
      resolve();
    };
  });
}

type RetryWake = {
  at: number;
  timer: NodeJS.Timeout;
  signal?: AbortSignal;
  abort: () => void;
};

function cancelWake(wake: RetryWake): void {
  if (retryWake !== wake) return;
  clearTimeout(wake.timer);
  wake.signal?.removeEventListener('abort', wake.abort);
  retryWake = undefined;
}

/// A retry is a process-wide job wake, not a reason to keep an otherwise idle job running. In
/// particular, its wall-clock timer must not hold open a job whose caller has stopped its clock.
function wakeAt(due: number, signal?: AbortSignal): void {
  if (retryWake && retryWake.at <= due) return;
  if (retryWake) cancelWake(retryWake);
  let wake: RetryWake;
  const timer = setTimeout(
    () => {
      cancelWake(wake);
      jobs()
        .run(INTAKE)
        .catch((err: unknown) => failed('intake not run', err));
    },
    Math.max(0, due - Date.now()),
  );
  timer.unref();
  wake = { at: due, timer, signal, abort: () => cancelWake(wake) };
  retryWake = wake;
  signal?.addEventListener('abort', wake.abort, { once: true });
  if (signal?.aborted) cancelWake(wake);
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

/**
 * The batches that may go now, without two of them sharing a unit, and when the first retry not held
 * back falls due. Two batches of one unit applied out of order would hand the engine its road
 * backwards, so a batch waiting for its next try, or already running, holds back every batch behind
 * it that shares a unit with it, and those hold back the ones that share a unit with them.
 *
 * Reads on until `room` is filled or the queue ends. A batch whose units are all held can neither go
 * nor hold back another, so the database passes it by: every row read adds a unit or is a batch of
 * uploads alone, and a unit's long queue costs no pages.
 */
async function readyHeads(running: Head[], room: number, signal?: AbortSignal) {
  const ready: Head[] = [];
  const now = Date.now();
  let due: number | undefined;
  let after = 0;
  const seqs = new Set(running.map((head) => head.seq));
  const held = new Map<string, Set<string>>();
  const heldIn = (head: Head) => {
    const units = held.get(head.orgId) ?? new Set();
    held.set(head.orgId, units);
    return units;
  };
  /// A unit is distinct in each organisation, while every batch here is read across them.
  const hold = (head: Head) => {
    const units = heldIn(head);
    for (const unit of head.units) units.add(unit);
  };
  for (const head of running) hold(head);
  while (ready.length < room && !signal?.aborted) {
    const heads = await headsAfter(after, held);
    for (const head of heads) {
      after = head.seq;
      /// A batch of uploads alone holds no unit, so a running one is known by its place only.
      if (seqs.has(head.seq)) continue;
      const units = heldIn(head);
      if (ready.length < room && !head.units.some((unit) => units.has(unit))) {
        const at = head.retryAt?.getTime() ?? 0;
        if (at <= now) ready.push(head);
        else due = Math.min(due ?? at, at);
      }
      hold(head);
    }
    if (!heads.length || heads.length < limits.intake.scan) break;
  }
  return { ready, due };
}

const headsAfter = (seq: number, held: Map<string, Set<string>>): Promise<Head[]> =>
  acrossOrgs(() =>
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
      .where(
        and(
          gt(batchQueue.seq, seq),
          isNull(batchQueue.failedAt),
          isNull(organization.deletedAt),
          ...[...held]
            .filter(([, units]) => units.size > 0)
            .map(([orgId, units]) =>
              or(
                ne(batchQueue.orgId, orgId),
                eq(batchQueue.units, []),
                not(arrayContained(batchQueue.units, [...units])),
              ),
            ),
        ),
      )
      .orderBy(asc(batchQueue.seq))
      .limit(limits.intake.scan),
  );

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
 * be set aside. A batch queued meanwhile, or whose wait for its next try is over, starts as soon as
 * a place is free and no earlier batch holds its units. Stops starting batches once `signal` is aborted and waits for the ones under way.
 */
// note: one process drains the queue; a second worker would need the rows claimed with
// FOR UPDATE SKIP LOCKED.
export async function drainQueue(signal?: AbortSignal): Promise<number> {
  let applied = 0;
  const active = new Map<number, { head: Head; done: Promise<void> }>();
  try {
    while (!signal?.aborted || active.size) {
      const arrived = arrival;
      /// Taken before the queue is read: a batch that ends during the read still held its units in it,
      /// so its end has to start another.
      const running = [...active.values()];
      let due: number | undefined;
      if (!signal?.aborted && running.length < limits.intake.atOnce) {
        const next = await readyHeads(
          running.map((run) => run.head),
          limits.intake.atOnce - running.length,
          signal,
        );
        due = next.due;
        for (const head of next.ready) {
          if (signal?.aborted) break;
          const done = runHead(head)
            .then((appliedOne) => {
              if (appliedOne) applied += 1;
            })
            .finally(() => active.delete(head.seq));
          const run = { head, done };
          active.set(head.seq, run);
          running.push(run);
        }
      }
      if (!running.length && (signal?.aborted || due === undefined)) break;
      /// Only work already under way belongs to this run. A due retry must wake the shared job
      /// rather than hold its promise open while no batch is running.
      if (!running.length) {
        wakeAt(due as number, signal);
        break;
      }
      const wakes = running.map((run) => run.done);
      let timer: NodeJS.Timeout | undefined;
      /// With no place free, a retry or a new arrival changes nothing.
      if (!signal?.aborted && running.length < limits.intake.atOnce) {
        wakes.push(arrived);
        if (due !== undefined) {
          const wait = Math.max(0, due - Date.now());
          wakes.push(new Promise((resolve) => (timer = setTimeout(resolve, wait))));
        }
      }
      let abortWait: (() => void) | undefined;
      if (signal && !signal.aborted) {
        wakes.push(
          new Promise<void>((resolve) => {
            abortWait = () => resolve();
            signal.addEventListener('abort', abortWait, { once: true });
            /// An abort between the guard and registering the listener must still wake the race.
            if (signal.aborted) resolve();
          }),
        );
      }
      try {
        await Promise.race(wakes);
      } finally {
        clearTimeout(timer);
        if (abortWait) signal?.removeEventListener('abort', abortWait);
      }
    }
    return applied;
  } catch (error) {
    /// A rejected run must not leave its siblings unattended: another drain would select their
    /// rows again and exceed the connection bound. Later failures do not hide the first one.
    await Promise.allSettled([...active.values()].map((run) => run.done));
    throw error;
  } finally {
    if (signal?.aborted && retryWake) cancelWake(retryWake);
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
