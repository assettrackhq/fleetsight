import type { TimeAlert, TimeOccurrence } from '@routly/contract';
import { wallAt } from '@routly/contract/plain';
import { and, eq, gt, isNull, lte, ne, or } from 'drizzle-orm';
import { DAY_MS } from '../../config/time.js';
import { type Db, db, type Tx } from '../../db/client.js';
import { currentOrg } from '../../db/org.js';
import { timeAlert, timeOccurrence } from '../../db/schema.js';
import { newId } from '../../infra/id.js';
import { installZone } from '../settings/index.js';
import type { Refusal } from './bad.js';
import { isScheduledWall, nextSlot, type Slot } from './calendar.js';
import { RECIPIENTS_CHANGED_RESULT } from './forget.js';
import { readTimeAlert as getTimeAlert } from './read.js';
import { draftOf, recipientsForSnapshot } from './recipients.js';
import { writeOccurrenceAudit } from './trace.js';

type By = { id: string; name: string };
export type SavedTimeAlert = { alert: TimeAlert; occurrenceId: string | null };
export type SaveTimeAlertResult = SavedTimeAlert | Refusal;

const CONFIGURATION_CHANGED_RESULT =
  'The configuration changed before this boundary; no mail was sent.';

/** Saving schedules only a future real boundary. It never evaluates telemetry or sends catch-up mail. */
export async function saveTimeAlert(
  asked: unknown,
  by: By,
  alertId?: string,
  at = new Date(),
): Promise<SaveTimeAlertResult> {
  const parsed = await draftOf(asked);
  if ('error' in parsed) return parsed;
  let madeId = alertId;
  let occurrenceId: string | null = null;
  const refused = await db.transaction(async (tx) => {
    const old = alertId
      ? (await tx.select().from(timeAlert).where(eq(timeAlert.id, alertId)).for('update'))[0]
      : undefined;
    if (alertId && !old) return { error: 'no such clock alert', status: 404 };
    let kept = old;
    if (old && alertId) {
      kept = (
        await tx
          .update(timeAlert)
          .set({ ...parsed, updatedAt: at })
          .where(eq(timeAlert.id, alertId))
          .returning()
      )[0];
    } else {
      madeId = newId();
      kept = (
        await tx
          .insert(timeAlert)
          .values({
            id: madeId,
            orgId: currentOrg(),
            createdBy: by.id,
            createdAt: at,
            ...parsed,
            updatedAt: at,
          })
          .returning()
      )[0];
    }
    if (!kept) return { error: 'no such clock alert', status: 404 };
    // Elapsed rows stay available for their due delivery or retryable missed history, including
    // during a pause. Compare calendar walls so a future nonexistent wall has the same protection.
    const localNow = new Date(wallAt(at.getTime(), await installZone())).toISOString().slice(0, 16);
    await tx
      .update(timeOccurrence)
      .set({
        status: 'cancelled',
        result: CONFIGURATION_CHANGED_RESULT,
        updatedAt: at,
      })
      .where(
        and(
          eq(timeOccurrence.alertId, kept.id),
          eq(timeOccurrence.status, 'pending'),
          gt(timeOccurrence.wall, localNow),
          // A save never changes the letter already being handed to the provider.
          isNull(timeOccurrence.processingAt),
        ),
      );
    // A real save supersedes every outstanding recipient reconstruction without rewriting its
    // saved letter, recipients, status or timestamp. This is provenance, not millisecond ordering.
    await tx
      .update(timeOccurrence)
      .set({ result: CONFIGURATION_CHANGED_RESULT })
      .where(
        and(
          eq(timeOccurrence.alertId, kept.id),
          eq(timeOccurrence.status, 'cancelled'),
          eq(timeOccurrence.result, RECIPIENTS_CHANGED_RESULT),
        ),
      );
    if (kept.enabled) {
      occurrenceId = await insertBoundary(
        tx,
        kept,
        nextOf(kept, await installZone(), at),
        'pending',
        at,
        true,
      );
    }
    return null;
  });
  if (refused) return refused;
  if (!madeId) return { error: 'no such clock alert', status: 404 };
  const alert = await getTimeAlert(madeId, at);
  if (!alert) return { error: 'no such clock alert', status: 404 };
  return { alert, occurrenceId };
}

export function nextOf(row: { wallTime: string; days: number[] }, zone: string, at: Date): Slot {
  // Seven selected weekdays always fall within eight calendar days, including one DST gap.
  return nextSlot(
    { wallTime: row.wallTime, days: row.days, zone },
    at.getTime(),
    at.getTime() + 8 * DAY_MS,
  )!;
}

export async function insertBoundary(
  tx: Db | Tx,
  row: typeof timeAlert.$inferSelect,
  slot: Slot,
  status: 'pending' | 'missed',
  at: Date,
  replaceCancelled = false,
  recipientCancellationOnly = false,
): Promise<string | null> {
  const recipients = await recipientsForSnapshot(row.recipientIds, tx);
  const zone = await installZone();
  const wall = slot.wall;
  const noEligible = !recipients.some((person) => person.status === 'pending');
  const recorded = noEligible && status === 'pending' ? 'failed' : status;
  const result = noEligible
    ? "No eligible active console recipient remains in this boundary's saved membership. No mail was sent."
    : status === 'pending'
      ? 'Waiting at the scheduled organisation-zone wall time. No mail has been sent yet.'
      : slot.instants.length === 0
        ? 'This local wall time did not exist. Retry explicitly to send; automatic catch-up sent no mail.'
        : 'This boundary was missed. Retry explicitly to send; automatic catch-up sent no mail.';
  const id = newId();
  const atInstant = slot.instants[0] === undefined ? null : new Date(slot.instants[0]);
  const inserted = await tx
    .insert(timeOccurrence)
    .values({
      id,
      orgId: currentOrg(),
      alertId: row.id,
      alertName: row.name,
      wall,
      zone,
      scheduledAt: atInstant,
      subject: row.subject,
      body: row.body,
      recipients,
      status: recorded,
      result,
      createdAt: at,
      updatedAt: at,
    })
    .onConflictDoNothing()
    .returning({ id: timeOccurrence.id });
  let kept = inserted[0];
  // A nonexistent wall has no instant to compare, so use its calendar wall. A missed reconstruction
  // may replace an elapsed recipient cancellation; a pending replacement still must be future.
  const localNow = new Date(wallAt(at.getTime(), zone)).toISOString().slice(0, 16);
  const slotElapsed = atInstant === null ? wall <= localNow : atInstant.getTime() <= at.getTime();
  const replacement = {
    alertName: row.name,
    zone,
    scheduledAt: atInstant,
    subject: row.subject,
    body: row.body,
    recipients,
    status: recorded as TimeOccurrence['status'],
    result,
    tries: 0,
    processingAt: null,
    processingToken: null,
    updatedAt: at,
  };
  if (!kept && replaceCancelled && (status === 'missed') === slotElapsed) {
    [kept] = await tx
      .update(timeOccurrence)
      .set(replacement)
      .where(
        and(
          eq(timeOccurrence.alertId, row.id),
          eq(timeOccurrence.wall, wall),
          eq(timeOccurrence.status, 'cancelled'),
          recipientCancellationOnly
            ? eq(timeOccurrence.result, RECIPIENTS_CHANGED_RESULT)
            : undefined,
          or(
            status === 'missed'
              ? lte(timeOccurrence.scheduledAt, at)
              : gt(timeOccurrence.scheduledAt, at),
            and(
              isNull(timeOccurrence.scheduledAt),
              status === 'missed'
                ? lte(timeOccurrence.wall, localNow)
                : gt(timeOccurrence.wall, localNow),
            ),
            // The candidate slot in the current zone decides elapsed versus future after a zone edit.
            ne(timeOccurrence.zone, zone),
          ),
        ),
      )
      .returning({ id: timeOccurrence.id });
  }
  // A pending boundary stored for the same local wall in the previous organisation zone moves to
  // this zone's instant instead of holding the old zone's time until it fires.
  if (!kept) {
    [kept] = await tx
      .update(timeOccurrence)
      .set(replacement)
      .where(
        and(
          eq(timeOccurrence.alertId, row.id),
          eq(timeOccurrence.wall, wall),
          eq(timeOccurrence.status, 'pending'),
          ne(timeOccurrence.zone, zone),
          isNull(timeOccurrence.processingAt),
        ),
      )
      .returning({ id: timeOccurrence.id });
  }
  if (!kept) return null;
  if (noEligible && recorded === 'failed')
    await tx
      .update(timeAlert)
      .set({ enabled: false, updatedAt: at })
      .where(eq(timeAlert.id, row.id));
  await writeOccurrenceAudit(
    row.id,
    kept.id,
    { wall, zone, status: recorded, result, recipients },
    tx,
  );
  return kept.id;
}

/** Serialize pending replacement with an owner's edit, using the alert state under the same lock. */
export async function insertCurrentBoundary(
  row: Pick<typeof timeAlert.$inferSelect, 'id' | 'enabled'>,
  slot: Slot,
  status: 'pending' | 'missed',
  at: Date,
  replaceCancelled = false,
) {
  if (!row.enabled) return null;
  return db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(timeAlert)
      .where(and(eq(timeAlert.id, row.id), eq(timeAlert.enabled, true)))
      .for('update');
    // A save takes this same lock. Recheck both its schedule and the cancellation provenance it
    // may have changed while a reconstruction candidate waited: neither a stale wall nor a
    // configuration cancellation can be brought back by the older pass.
    if (!current || !isScheduledWall(current, slot.wall)) return null;
    return insertBoundary(tx, current, slot, status, at, replaceCancelled, true);
  });
}
