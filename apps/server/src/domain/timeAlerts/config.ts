import type { TimeAlert } from '@routly/contract';
import { and, eq, isNull } from 'drizzle-orm';
import { DAY_MS } from '../../config/time.js';
import { type Db, db, type Tx } from '../../db/client.js';
import { currentOrg } from '../../db/org.js';
import { timeAlert, timeOccurrence } from '../../db/schema.js';
import { newId } from '../../infra/id.js';
import { installZone } from '../settings/index.js';
import type { Refusal } from './bad.js';
import { nextSlot, type Slot } from './calendar.js';
import { readTimeAlert as getTimeAlert } from './read.js';
import { draftOf, recipientsFor } from './recipients.js';
import { writeOccurrenceAudit } from './trace.js';

type By = { id: string; name: string };
export type SaveTimeAlertResult = TimeAlert | Refusal;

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
  const refused = await db.transaction(async (tx) => {
    const old = alertId
      ? (await tx.select().from(timeAlert).where(eq(timeAlert.id, alertId)))[0]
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
    // Old future snapshots are cancelled before a replacement is inserted. History is untouched.
    await tx
      .update(timeOccurrence)
      .set({
        status: 'cancelled',
        result: 'The configuration changed before this boundary; no mail was sent.',
        updatedAt: at,
      })
      .where(
        and(
          eq(timeOccurrence.alertId, kept.id),
          eq(timeOccurrence.status, 'pending'),
          // A save never changes the letter already being handed to the provider.
          isNull(timeOccurrence.processingAt),
        ),
      );
    if (kept.enabled) {
      await insertBoundary(tx, kept, nextOf(kept, await installZone(), at), 'pending', at, true);
    }
    return null;
  });
  if (refused) return refused;
  if (!madeId) return { error: 'no such clock alert', status: 404 };
  return (await getTimeAlert(madeId, at)) ?? { error: 'no such clock alert', status: 404 };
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
): Promise<string | null> {
  const found = await recipientsFor(row.recipientIds, tx);
  const users = 'error' in found ? [] : found.users;
  const recipients = row.recipientIds.map((id) => ({
    userId: id,
    name: users.find((one) => one.id === id)?.name ?? 'Recipient unavailable',
    email: users.find((one) => one.id === id)?.email ?? '',
    role: users.find((one) => one.id === id)?.role ?? null,
    status: 'pending' as const,
  }));
  const zone = await installZone();
  const wall = slot.wall;
  const result =
    'error' in found
      ? `Not scheduled: ${found.error}`
      : status === 'pending'
        ? 'Waiting at the scheduled organisation-zone wall time. No mail has been sent yet.'
        : slot.instants.length === 0
          ? 'This local wall time did not exist. Retry explicitly to send; automatic catch-up sent no mail.'
          : 'This boundary was missed. Retry explicitly to send; automatic catch-up sent no mail.';
  const id = newId();
  const inserted = await tx
    .insert(timeOccurrence)
    .values({
      id,
      orgId: currentOrg(),
      alertId: row.id,
      alertName: row.name,
      wall,
      zone,
      scheduledAt: slot.instants[0] === undefined ? null : new Date(slot.instants[0]),
      subject: row.subject,
      body: row.body,
      recipients,
      status,
      result,
      createdAt: at,
      updatedAt: at,
    })
    .onConflictDoNothing()
    .returning({ id: timeOccurrence.id });
  let kept = inserted[0];
  // The same wall after an edit can be a reconfigured future, never a historical missed/failed row.
  if (!kept && replaceCancelled) {
    [kept] = await tx
      .update(timeOccurrence)
      .set({
        alertName: row.name,
        zone,
        scheduledAt: slot.instants[0] === undefined ? null : new Date(slot.instants[0]),
        subject: row.subject,
        body: row.body,
        recipients,
        status,
        result,
        tries: 0,
        processingAt: null,
        processingToken: null,
        updatedAt: at,
      })
      .where(
        and(
          eq(timeOccurrence.alertId, row.id),
          eq(timeOccurrence.wall, wall),
          eq(timeOccurrence.status, 'cancelled'),
        ),
      )
      .returning({ id: timeOccurrence.id });
  }
  if (!kept) return null;
  await writeOccurrenceAudit(row.id, kept.id, { wall, zone, status, result, recipients }, tx);
  return kept.id;
}
