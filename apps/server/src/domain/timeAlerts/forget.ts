import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { type Db, db, type Tx } from '../../db/client.js';
import { timeAlert, timeOccurrence } from '../../db/schema.js';

/** Maintenance recognises only this cancellation as safe to rebuild after the recipients change. */
export const RECIPIENTS_CHANGED_RESULT =
  'The recipients changed before this boundary; no mail was sent.';

/** Removing a person changes only future slots; saved occurrences keep their immutable letter. */
export async function forgetTimeAlertPerson(
  userId: string,
  store: Db | Tx = db,
  at = new Date(),
): Promise<string[]> {
  const remaining = sql`(select coalesce(jsonb_agg(person), '[]'::jsonb) from jsonb_array_elements_text(${timeAlert.recipientIds}) person where person <> ${userId})`;
  const rows = await store
    .update(timeAlert)
    .set({
      recipientIds: sql`${remaining}`,
      // Removing a person must not resume a deliberately paused schedule.
      enabled: sql`case when jsonb_array_length(${remaining}) = 0 then false else ${timeAlert.enabled} end`,
      updatedAt: new Date(),
    })
    .where(sql`${timeAlert.recipientIds} ? ${userId}`)
    .returning({ id: timeAlert.id });
  if (rows.length === 0) return [];
  await store
    .update(timeOccurrence)
    .set({
      status: 'cancelled',
      result: RECIPIENTS_CHANGED_RESULT,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(timeOccurrence.status, 'pending'),
        isNull(timeOccurrence.processingAt),
        sql`${timeOccurrence.wall} > to_char(timezone(${timeOccurrence.zone}, ${at}), 'YYYY-MM-DD"T"HH24:MI')`,
        sql`${timeOccurrence.recipients} @> ${JSON.stringify([{ userId }])}::jsonb`,
        inArray(
          timeOccurrence.alertId,
          rows.map((row) => row.id),
        ),
      ),
    );
  return rows.map((row) => row.id);
}
