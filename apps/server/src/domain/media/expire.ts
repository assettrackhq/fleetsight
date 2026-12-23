// Clips past their date leave the store; their rows stay behind as `gone`.
import { and, asc, eq, isNull, lt, notInArray, or } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { db } from '../../db/client.js';
import { media } from '../../db/schema.js';
import { failed, log } from '../../infra/log.js';
import { media as storage } from '../../ports/index.js';

/**
 * Expires up to a batch of clips and returns how many went. A file the store cannot delete is
 * logged and left `ready` for the next pass; it is skipped for the rest of this one, so it neither
 * stops the sweep nor takes a place in the batch from the clips behind it. A pass ends after a
 * batch's worth of refusals or once failed deletes have cost more than their time budget: a store
 * that is down, fast or slow, is not walked through the whole backlog.
 */
const unheld = (now: Date) => or(isNull(media.heldUntil), lt(media.heldUntil, now));

export async function expireClips(now: Date): Promise<number> {
  const skipped: string[] = [];
  let expired = 0;
  let failedFor = 0;
  let refused = 0;

  while (expired < limits.retention.batch) {
    const due = await db
      .select({ id: media.id, storageKey: media.storageKey })
      .from(media)
      // A hold outlives the install's days: while `heldUntil` is ahead, the file is not the sweep's
      // to delete, whatever `expiresAt` says.
      .where(
        and(
          eq(media.status, 'ready'),
          lt(media.expiresAt, now),
          unheld(now),
          skipped.length > 0 ? notInArray(media.id, skipped) : undefined,
        ),
      )
      .orderBy(asc(media.expiresAt))
      .limit(limits.retention.batch - expired);
    if (due.length === 0) break;

    for (const row of due) {
      const started = Date.now();
      try {
        /// The row is locked and read again before the file goes: a hold that landed since the
        /// select keeps it, and one arriving now waits and then finds it gone.
        const went = await db.transaction(async () => {
          const [still] = await db
            .select({ id: media.id })
            .from(media)
            .where(and(eq(media.id, row.id), eq(media.status, 'ready'), unheld(now)))
            .for('update');
          if (!still) return false;
          await storage().remove(row.storageKey);
          // The row stays as `gone`: an owner asking why a clip is missing deserves an answer, and
          // one row is cheaper than the clip was.
          await db.update(media).set({ status: 'gone' }).where(eq(media.id, row.id));
          return true;
        });
        if (went) expired += 1;
        else skipped.push(row.id);
      } catch (err) {
        failedFor += Date.now() - started;
        refused += 1;
        skipped.push(row.id);
        failed('expiring a clip', err, { id: row.id, key: row.storageKey });
        if (refused >= limits.retention.batch || failedFor > limits.retention.failedDeleteBudget) {
          log.warn(
            { skipped: skipped.length },
            'retention stopped: the store keeps refusing deletes',
          );
          return expired;
        }
      }
    }
  }
  return expired;
}
