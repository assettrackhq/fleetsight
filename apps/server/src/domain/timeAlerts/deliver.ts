import type { TimeOccurrence } from '@routly/contract';
import { wallAt } from '@routly/contract/plain';
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt, lte, ne } from 'drizzle-orm';
import { notifyLimits as limits } from '../../config/notifyLimits.js';
import { db } from '../../db/client.js';
import { timeAlert, timeOccurrence, user } from '../../db/schema.js';
import { newId } from '../../infra/id.js';
import type { MailDeliveryOutcome } from '../../infra/mail.js';
import { sendMailDetailed } from '../../infra/mail.js';
import { installZone } from '../settings/index.js';
import type { Refusal } from './bad.js';
import { nextSlot, slotsBetween, wallLabel } from './calendar.js';
import { insertBoundary } from './config.js';
import { clockLetter } from './letter.js';
import { shownOccurrence, timeOccurrenceFor } from './read.js';
import { traceTimeOccurrence, traceTimeOutcome, writeOccurrenceAudit } from './trace.js';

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
        isNull(timeOccurrence.processingAt),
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
): Promise<TimeOccurrence | null> {
  const claimed = await claim(id, mode === 'retry', at);
  if (!claimed) return null;
  const { row, token } = claimed;
  const recipients = row.recipients.map((one) => ({ ...one }));
  // A first attempt never selects removed users. A retry uses only its snapshot,
  // even when that person was removed after a genuine earlier attempt.
  const live =
    row.tries === 0
      ? await db
          .select({ id: user.id, role: user.role })
          .from(user)
          .where(
            inArray(
              user.id,
              recipients.map((one) => one.userId),
            ),
          )
      : [];
  const active = new Set(
    live.filter((one) => !one.role.startsWith('uiGuest_')).map((one) => one.id),
  );
  for (const person of recipients) {
    if (person.status === 'sent') continue;
    if ((row.tries === 0 && !active.has(person.userId)) || !person.email) {
      person.status = 'skipped';
      person.error = 'This recipient is no longer an active console user. No mail was sent.';
      if (!(await saveRecipients(id, token, recipients))) return null;
      continue;
    }
    let result: MailDeliveryOutcome;
    await processPerson(row);
    try {
      result = await sendMailDetailed(await clockLetter(person.email, row.subject, row.body));
    } catch {
      // A substitution that violates the mail port's non-throwing contract still leaves useful history.
      result = {
        sent: false as const,
        detail: 'The mail provider returned no delivery result. Retry this recipient.',
      };
    }
    person.status = result.sent ? 'sent' : 'failed';
    person.error = result.sent ? undefined : result.detail;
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

/** An expired SMTP result is unknowable, so a restart never turns its claim into another automatic letter. */
async function recoverClaims(now: Date) {
  const recovered = await db
    .update(timeOccurrence)
    .set({
      status: 'missed',
      processingAt: null,
      processingToken: null,
      updatedAt: now,
      result:
        'Sending was interrupted and the provider outcome may be unknown. Review the saved recipient outcomes before explicitly retrying; anyone marked sent will not be contacted again.',
    })
    .where(
      and(
        isNotNull(timeOccurrence.processingAt),
        lt(timeOccurrence.processingAt, new Date(now.getTime() - limits.firings.leaseMs)),
      ),
    )
    .returning();
  for (const row of recovered)
    await writeOccurrenceAudit(row.alertId, row.id, {
      wall: row.wall,
      zone: row.zone,
      status: row.status,
      result: row.result,
      reason: 'expired_claim',
      recipients: row.recipients,
    });
}

/** Reconstruction writes missed rows only, even on the first start after a long provider outage. */
async function restoreMissedWalls(now: Date) {
  const zone = await installZone();
  const alerts = await db.select().from(timeAlert).orderBy(asc(timeAlert.id));
  for (const alert of alerts) {
    const [last] = await db
      .select({ wall: timeOccurrence.wall })
      .from(timeOccurrence)
      .where(and(eq(timeOccurrence.alertId, alert.id), ne(timeOccurrence.status, 'cancelled')))
      .orderBy(desc(timeOccurrence.wall))
      .limit(1);
    if (!last && !alert.enabled) continue;
    const clock = { wallTime: alert.wallTime, days: alert.days, zone };
    if (last) {
      for (const slot of slotsBetween(clock, last.wall, now.getTime()))
        await insertBoundary(db, alert, slot, 'missed', now);
      if (alert.enabled) {
        const next = nextSlot(clock, now.getTime());
        if (next) await insertBoundary(db, alert, next, 'pending', now);
      }
    } else {
      const next = nextSlot(clock, now.getTime());
      if (next) await insertBoundary(db, alert, next, 'pending', now);
    }
  }
}

async function reconcile(now: Date) {
  await recoverClaims(now);
  await restoreMissedWalls(now);
  const cutoff = new Date(now.getTime() - limits.firings.latestMs);
  const overdue = await db
    .update(timeOccurrence)
    .set({
      status: 'missed',
      updatedAt: now,
      result:
        'This scheduled boundary passed without automatic mail. Retry explicitly to send its fixed subject and body.',
    })
    .where(
      and(
        eq(timeOccurrence.status, 'pending'),
        lte(timeOccurrence.scheduledAt, cutoff),
        isNull(timeOccurrence.processingAt),
      ),
    )
    .returning();
  const gaps = await db
    .select()
    .from(timeOccurrence)
    .where(and(eq(timeOccurrence.status, 'pending'), isNull(timeOccurrence.scheduledAt)));
  for (const gap of gaps) {
    const nowWall = new Date(wallAt(now.getTime(), gap.zone)).toISOString().slice(0, 16);
    if (gap.wall > nowWall) continue;
    const [missed] = await db
      .update(timeOccurrence)
      .set({
        status: 'missed',
        updatedAt: now,
        result:
          'This local wall time did not exist. No automatic mail was sent; retry explicitly to send its fixed subject and body.',
      })
      .where(and(eq(timeOccurrence.id, gap.id), eq(timeOccurrence.status, 'pending')))
      .returning();
    if (missed) overdue.push(missed);
  }
  for (const row of overdue)
    await writeOccurrenceAudit(row.alertId, row.id, {
      wall: row.wall,
      zone: row.zone,
      status: 'missed',
      result: row.result,
    });
  // A gap has no eligible instant. Reconcile its continuation in this same tick rather than wait
  // for the next timer; this also restores a future wall after every normal due/missed pass.
  const active = await db.select().from(timeAlert).where(eq(timeAlert.enabled, true));
  const zone = await installZone();
  for (const alert of active) {
    const next = nextSlot({ wallTime: alert.wallTime, days: alert.days, zone }, now.getTime());
    if (next) await insertBoundary(db, alert, next, 'pending', now);
  }
  const eligible = await db
    .select({ id: timeOccurrence.id })
    .from(timeOccurrence)
    .where(
      and(
        eq(timeOccurrence.status, 'pending'),
        isNull(timeOccurrence.processingAt),
        lte(timeOccurrence.scheduledAt, now),
        gte(timeOccurrence.scheduledAt, cutoff),
        lt(timeOccurrence.createdAt, now),
      ),
    )
    .orderBy(asc(timeOccurrence.scheduledAt));
  for (const row of eligible) await attemptTimeOccurrence(row.id, 'due', now);
}

/** Called inside one organisation scope by the job. */
export const maintainTimeAlerts = async (now = new Date()): Promise<void> => reconcile(now);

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
