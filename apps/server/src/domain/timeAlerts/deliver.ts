import type { TimeOccurrence } from '@routly/contract';
import { and, eq, exists, isNull } from 'drizzle-orm';
import { notifyLimits as limits } from '../../config/notifyLimits.js';
import { db } from '../../db/client.js';
import { timeAlert, timeOccurrence } from '../../db/schema.js';
import { newId } from '../../infra/id.js';
import type { MailDeliveryOutcome } from '../../infra/mail.js';
import { sendMailDetailed } from '../../infra/mail.js';
import type { Refusal } from './bad.js';
import { wallLabel } from './calendar.js';
import { clockLetter } from './letter.js';
import { shownOccurrence, timeOccurrenceFor } from './read.js';
import { recipientsAtBoundary } from './recipients.js';
import { traceTimeOccurrence, traceTimeOutcome } from './trace.js';

type Row = typeof timeOccurrence.$inferSelect;
const RETRYABLE = new Set(['missed', 'failed', 'partial']);

async function claim(
  id: string,
  retry: boolean,
  at: Date,
): Promise<{ row: Row; token: string } | null> {
  const [row] = await db.select().from(timeOccurrence).where(eq(timeOccurrence.id, id));
  const allowed = retry ? RETRYABLE.has(row?.status ?? '') : row?.status === 'pending';
  if (!row || !allowed || row.processingAt) return null;
  if (!retry && (!row.scheduledAt || row.scheduledAt > at)) return null;
  const token = newId();
  const [claimed] = await db
    .update(timeOccurrence)
    .set({ processingAt: at, processingToken: token, updatedAt: at })
    .where(
      and(
        eq(timeOccurrence.id, id),
        eq(timeOccurrence.status, row.status),
        eq(timeOccurrence.updatedAt, row.updatedAt),
        isNull(timeOccurrence.processingAt),
        ...(retry
          ? []
          : [
              exists(
                db
                  .select()
                  .from(timeAlert)
                  .where(
                    and(eq(timeAlert.id, timeOccurrence.alertId), eq(timeAlert.enabled, true)),
                  ),
              ),
            ]),
      ),
    )
    .returning();
  if (!claimed) return null;
  await traceTimeOccurrence(row.alertId, id, {
    wall: row.wall,
    zone: row.zone,
    state: 'claim',
    alertId: row.alertId,
    mode: retry ? 'retry' : 'due',
    tries: row.tries + 1,
  });
  return { row: claimed, token };
}

async function submitRecipient(
  id: string,
  token: string,
  recipients: Row['recipients'],
  person: Row['recipients'][number],
  send: () => Promise<MailDeliveryOutcome>,
): Promise<MailDeliveryOutcome | null> {
  // Hold this row's lock from the ownership check through the provider exchange and its saved
  // outcome. Expired-claim recovery then waits for this commit instead of racing a former sender.
  return db.transaction(async (tx) => {
    const [owned] = await tx
      .select({ id: timeOccurrence.id })
      .from(timeOccurrence)
      .where(and(eq(timeOccurrence.id, id), eq(timeOccurrence.processingToken, token)))
      .for('update');
    if (!owned) return null;
    await tx
      .update(timeOccurrence)
      .set({ processingAt: new Date(), updatedAt: new Date() })
      .where(eq(timeOccurrence.id, id));
    let result: MailDeliveryOutcome;
    try {
      result = await send();
    } catch {
      // A substitution that violates the mail port's non-throwing contract still leaves useful history.
      result = {
        sent: false,
        attempted: false,
        detail: 'The mail provider returned no delivery result. Retry this recipient.',
      };
    }
    person.status = result.sent ? 'sent' : 'failed';
    person.providerAttempted = Boolean(person.providerAttempted || result.attempted || result.sent);
    person.error = result.sent ? undefined : result.detail;
    await tx
      .update(timeOccurrence)
      .set({ recipients, updatedAt: new Date() })
      .where(eq(timeOccurrence.id, id));
    return result;
  });
}

/** Each recipient outcome is committed before the next provider exchange, under the attempt's fence. */
async function saveRecipients(id: string, token: string, recipients: Row['recipients']) {
  return (
    (
      await db
        .update(timeOccurrence)
        .set({ recipients, updatedAt: new Date() })
        .where(and(eq(timeOccurrence.id, id), eq(timeOccurrence.processingToken, token)))
        .returning({ id: timeOccurrence.id })
    ).length === 1
  );
}

function outcome(recipients: Row['recipients'], row: Row) {
  if (recipients.length === 0)
    return {
      status: 'failed' as const,
      result: 'This occurrence contains no saved recipients. No mail was sent.',
    };
  if (recipients.every((one) => one.status === 'skipped'))
    return {
      status: 'failed' as const,
      result:
        "No eligible active console recipient remains in this occurrence's saved membership. No mail was sent.",
    };
  const sent = recipients.filter((one) => one.status === 'sent');
  const unsent = recipients.filter((one) => one.status !== 'sent');
  const wall = `${wallLabel(row.wall)} ${row.zone}`;
  const letter = `Subject: ${row.subject}. Body: ${row.body}. Wall: ${wall}`;
  const status =
    unsent.length === 0
      ? ('sent' as const)
      : sent.length > 0
        ? ('partial' as const)
        : ('failed' as const);
  if (!unsent.length)
    return { status, result: `Sent to ${sent.map((one) => one.name).join(', ')}: ${letter}` };
  const failures = unsent
    .map((one) => `${one.name}: ${one.error ?? 'No delivery result'}`)
    .join('; ');
  return {
    status,
    result: `${sent.length ? `Sent to ${sent.map((one) => one.name).join(', ')}. ` : ''}Not sent to ${unsent.map((one) => one.name).join(', ')}. ${failures}. ${letter}. Retry sends only undelivered recipients using this exact fixed body.`,
  };
}

/** Automatic dispatch only handles a persisted pending row, never one reconstructed as missed. */
export async function attemptTimeOccurrence(
  id: string,
  mode: 'due' | 'retry' = 'due',
  at = new Date(),
  processPerson: (row: Row) => void | Promise<void> = () => {},
  signal?: AbortSignal,
  now: () => number = Date.now,
): Promise<TimeOccurrence | null> {
  const claimed = await claim(id, mode === 'retry', at);
  if (!claimed) return null;
  const { row, token } = claimed;
  const recipients = row.recipients.map((one) => ({ ...one }));
  // Without provider evidence a snapshot must be live. A genuine earlier attempt may retry its
  // saved address without opting in somebody removed afterwards.
  const live = await recipientsAtBoundary(recipients.map((one) => one.userId));
  const active = new Set(live.map((one) => one.id));
  const started = now();
  const deadline =
    mode === 'due' && row.scheduledAt ? row.scheduledAt.getTime() + limits.firings.latestMs : null;
  let stopped: string | null = null;
  for (const person of recipients) {
    if (person.status !== 'sent' && person.status !== 'skipped') {
      if (signal?.aborted) {
        stopped = 'Delivery stopped during shutdown before this recipient was contacted.';
      } else if (deadline !== null && at.getTime() + now() - started > deadline) {
        stopped = 'The automatic delivery window expired before this recipient was contacted.';
      }
      if (stopped) {
        person.status = 'failed';
        person.error = `${stopped} Retry explicitly; no provider result was recorded.`;
      }
    }
    if (stopped) continue;
    if (person.status === 'sent') continue;
    // Eligibility-skipped people never enter a later retry; a provider-failed person still can.
    if (person.status === 'skipped') continue;
    // Removed people remain retryable only after their own provider exchange, not merely because
    // another recipient completed an occurrence. Local rate limits never confer that permission.
    if (!person.providerAttempted && !active.has(person.userId)) {
      person.status = 'skipped';
      person.error = 'This recipient is no longer an active console user. No mail was sent.';
      if (!(await saveRecipients(id, token, recipients))) return null;
      continue;
    }
    if (!person.email) {
      person.status = 'skipped';
      person.error = 'The saved recipient has no email address. No mail was sent.';
      if (!(await saveRecipients(id, token, recipients))) return null;
      continue;
    }
    const letter = await clockLetter(person.email, row.subject, row.body);
    await processPerson(row);
    // The row lock coordinates claim recovery with this exchange; it does not claim SMTP
    // idempotency or turn a transport timeout into a known provider outcome.
    const result = await submitRecipient(id, token, recipients, person, () =>
      sendMailDetailed(letter),
    );
    if (!result) return null;
    if (!(await saveRecipients(id, token, recipients))) return null;
  }
  const result = outcome(recipients, row);
  const [done] = await db
    .update(timeOccurrence)
    .set({
      recipients,
      ...result,
      tries: row.tries + 1,
      processingAt: null,
      processingToken: null,
      updatedAt: new Date(),
    })
    .where(and(eq(timeOccurrence.id, id), eq(timeOccurrence.processingToken, token)))
    .returning();
  if (!done) return null;
  await traceTimeOutcome(done);
  return shownOccurrence(done);
}

export async function retryTimeOccurrence(
  alertId: string,
  id: string,
): Promise<TimeOccurrence | Refusal> {
  const row = await timeOccurrenceFor(id);
  if (!row || row.alertId !== alertId)
    return {
      error: 'This clock alert or its occurrence is not in this organisation.',
      status: 404,
    };
  if (row.status === 'sent') return shownOccurrence(row);
  if (!RETRYABLE.has(row.status) || row.processingAt) {
    return {
      error:
        'Only a missed, failed or partially delivered occurrence without an active claim can be retried.',
      status: 409,
    };
  }
  const done = await attemptTimeOccurrence(id, 'retry');
  return (
    done ?? {
      error: 'This occurrence changed while retry was requested. Refresh its delivery history.',
      status: 409,
    }
  );
}
