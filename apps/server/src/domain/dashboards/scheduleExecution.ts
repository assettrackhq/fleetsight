// Executing one saved-report schedule boundary: resolve the persisted scheduling principal against
// the live member, run the latest saved definition with the principal's current role, and preserve
// the subject/body plus each recipient's provider outcome. A boundary key is claimed once; a
// failed or partial run may be retried explicitly without contacting a recipient already accepted.
import {
  can,
  measurementOf,
  type ReportRecipientOutcome,
  type ReportRunStatus,
} from '@routly/contract';
import { and, eq, inArray, isNull, lt, or } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { db } from '../../db/client.js';
import { reportSchedule, reportScheduleRun, user } from '../../db/schema.js';
import { newId } from '../../infra/id.js';
import { mailConfigured } from '../../infra/mail.js';
import { render } from '../../reports/render.js';
import { expandStoredDriverSpec } from './driverScopes.js';
import { getSavedReport, runReport } from './report.js';
import {
  currentRetryMember,
  isActiveConsoleRole,
  type ScheduleActor,
  type ScheduleMember,
  shownSchedule,
} from './schedule.js';
import type { ScheduleOccurrence } from './scheduleBoundary.js';
import {
  errorOf,
  finishRun,
  occurrenceFromRow,
  type ScheduleRunOutcome,
  submitRecipient,
} from './scheduleProgress.js';
import {
  failureSummary,
  liveRecipients,
  retryRecipients,
  statusOfOutcomes,
} from './scheduleRecipients.js';
import { findOrCreateRun, shownRun } from './scheduleRuns.js';

type Person = {
  id: string;
  name: string;
  email: string;
  role: string;
  measurement: Parameters<typeof measurementOf>[0];
};

export const RETRYABLE: ReportRunStatus[] = ['failed', 'partial'];

export type { ScheduleRunOutcome };

/**
 * Execute one boundary. `due` claims only a pending boundary of an enabled schedule and never
 * repeats a finished one; `retry` reuses the same run row for failed or partially sent recipients.
 */
export async function attemptScheduleBoundary(
  scheduleId: string,
  occurrence: ScheduleOccurrence,
  mode: 'due' | 'retry' = 'due',
  at = new Date(),
  signal?: AbortSignal,
  actor?: ScheduleActor | null,
): Promise<ScheduleRunOutcome> {
  const [schedule] = await db
    .select()
    .from(reportSchedule)
    .where(eq(reportSchedule.id, scheduleId))
    .limit(1);
  if (!schedule) return { error: 'no such schedule', status: 404 };
  let retryMember: ScheduleMember | null = null;
  if (mode === 'retry') {
    const checked = await currentRetryMember(actor);
    if ('error' in checked) return { error: checked.error, status: checked.status };
    retryMember = checked;
    const report = await getSavedReport(schedule.reportId);
    if (!report)
      return {
        error: `The saved report for schedule ${schedule.id} is no longer available.`,
        status: 404,
      };
    const allowed = await expandStoredDriverSpec(report.spec, retryMember.role);
    if ('error' in allowed)
      return {
        error: `Retry actor ${retryMember.name} is unauthorized for report ${report.name}: ${allowed.error}`,
        status: 403,
      };
  }
  if (mode === 'due' && !schedule.enabled)
    return { error: 'This schedule is paused.', status: 409 };
  const row = await findOrCreateRun(schedule, occurrence);
  if (mode === 'retry' && row.status === 'sent')
    return { run: shownRun(row), schedule: shownSchedule(schedule) };
  if (row.status !== 'pending' && !(mode === 'retry' && RETRYABLE.includes(row.status)))
    return mode === 'retry'
      ? { error: 'Only a failed or partially sent run can be retried.', status: 409 }
      : { run: shownRun(row), schedule: shownSchedule(schedule) };
  const staleCut = new Date(at.getTime() - limits.reports.schedule.leaseMs);
  if (mode === 'retry' && row.processingAt && row.processingAt > staleCut)
    return { error: 'This schedule run is already executing.', status: 409 };
  if (mode === 'due' && row.processingAt)
    return { run: shownRun(row), schedule: shownSchedule(schedule) };
  const token = newId();
  const [claimed] = await db
    .update(reportScheduleRun)
    .set({ processingAt: at, processingToken: token, updatedAt: at })
    .where(
      and(
        eq(reportScheduleRun.id, row.id),
        mode === 'due'
          ? eq(reportScheduleRun.status, 'pending')
          : inArray(reportScheduleRun.status, RETRYABLE),
        mode === 'due'
          ? isNull(reportScheduleRun.processingAt)
          : or(
              isNull(reportScheduleRun.processingAt),
              lt(reportScheduleRun.processingAt, staleCut),
            ),
      ),
    )
    .returning();
  if (!claimed)
    return mode === 'retry'
      ? { error: 'This schedule run changed while retry was requested.', status: 409 }
      : { run: shownRun(row), schedule: shownSchedule(schedule) };

  const occ = mode === 'retry' ? occurrenceFromRow(claimed) : occurrence;
  const zone = mode === 'retry' ? claimed.zone : schedule.zone;
  const activeRetry = mode === 'retry' ? retryMember : null;
  const [person] =
    mode === 'due'
      ? ((await db
          .select({
            id: user.id,
            name: user.name,
            email: user.email,
            role: user.role,
            measurement: user.measurement,
          })
          .from(user)
          .where(eq(user.id, schedule.principalId))
          .limit(1)) as Person[])
      : [];
  const preparedRetry = mode === 'retry' && claimed.body !== '';
  const failStatus: ReportRunStatus = preparedRetry
    ? statusOfOutcomes(claimed.recipients)
    : 'failed';
  const fail = (
    error: string,
    extra: Partial<{ subject: string; body: string; recipients: ReportRecipientOutcome[] }> = {},
  ) =>
    finishRun(claimed, token, schedule, occ, mode, at, {
      status: failStatus,
      error,
      subject:
        extra.subject ??
        (claimed.subject || (preparedRetry ? claimed.subject : 'Scheduled report failed')),
      body: extra.body ?? claimed.body,
      recipients: extra.recipients ?? claimed.recipients,
    });

  const scheduledName = schedule.principalName || schedule.principalId;
  let shownName = '';
  let role: ScheduleMember['role'];
  let measurement: ReturnType<typeof measurementOf>;
  if (mode === 'retry') {
    if (!activeRetry)
      return {
        error: 'An authenticated organization member is required to retry a scheduled report.',
        status: 403,
      };
    shownName = activeRetry.name || activeRetry.id;
    role = activeRetry.role;
    measurement = measurementOf(activeRetry.measurement);
  } else {
    if (!person)
      return fail(
        `Scheduling principal ${scheduledName} is missing: the member is no longer in this organization.`,
      );
    shownName = person.name || person.id || scheduledName;
    if (!isActiveConsoleRole(person.role))
      return fail(
        `Scheduling principal ${shownName} is disabled and cannot execute scheduled reports.`,
      );
    role = person.role;
    if (!can(role, 'report.run'))
      return fail(
        `Scheduling principal ${shownName} is unauthorized: it no longer holds report.run.`,
      );
    measurement = measurementOf(person.measurement as Parameters<typeof measurementOf>[0]);
  }
  const report = await getSavedReport(schedule.reportId);
  if (!report)
    return mode === 'retry'
      ? {
          error: `The saved report for schedule ${schedule.id} is no longer available.`,
          status: 404,
        }
      : fail(
          `Scheduling principal ${shownName} is unauthorized: saved report ${schedule.reportId} is no longer visible.`,
        );

  const reusePrepared =
    preparedRetry && activeRetry !== null && claimed.preparedBy === activeRetry.id;
  const selectedIds = schedule.recipientIds ?? [];
  let subject: string;
  let body: string;
  let outcomes: ReportRecipientOutcome[];
  if (reusePrepared) {
    subject = claimed.subject;
    body = claimed.body;
    outcomes = await retryRecipients(claimed.recipients, selectedIds);
  } else {
    const result = await runReport(
      { reportId: schedule.reportId, from: occ.fromDay, to: occ.toDay },
      zone,
      role,
    );
    if ('error' in result) {
      if ('forbidden' in result && result.forbidden)
        return fail(
          `${mode === 'retry' ? 'Retry actor' : 'Scheduling principal'} ${shownName} is unauthorized for report ${report.name}: ${result.error}`,
        );
      return fail(`Report ${report.name} failed: ${result.error}`);
    }
    const range = occ.fromDay === occ.toDay ? occ.fromDay : `${occ.fromDay} to ${occ.toDay}`;
    subject = `${report.name}: ${range} (${zone})`;
    body = `# ${report.name}\n\nPeriod: ${range} (${zone})\n\n${render(
      result,
      'md',
      measurement,
      zone,
    )}\n`;
    outcomes =
      claimed.recipients.length > 0
        ? await retryRecipients(claimed.recipients, selectedIds)
        : await liveRecipients(selectedIds);
  }
  const prepared = await db
    .update(reportScheduleRun)
    .set({
      subject,
      body,
      recipients: outcomes,
      preparedBy: mode === 'retry' ? (activeRetry?.id ?? '') : schedule.principalId,
      updatedAt: new Date(),
    })
    .where(and(eq(reportScheduleRun.id, claimed.id), eq(reportScheduleRun.processingToken, token)))
    .returning();
  if (!prepared) return { error: 'This schedule run changed while it was executing.', status: 409 };

  if (outcomes.length === 0)
    return finishRun(claimed, token, schedule, occ, mode, at, {
      status: 'failed',
      error: failureSummary(outcomes),
      subject,
      body,
      recipients: outcomes,
    });
  if (!mailConfigured()) {
    const error =
      'Mail delivery is not configured on this install. Set FS_SMTP_URL and FS_MAIL_FROM before retrying.';
    for (const personOutcome of outcomes) {
      if (personOutcome.status !== 'pending') continue;
      personOutcome.status = 'failed';
      personOutcome.error = error;
    }
    const status = statusOfOutcomes(outcomes);
    return finishRun(claimed, token, schedule, occ, mode, at, {
      status,
      error: status === 'partial' ? error : errorOf(status, outcomes),
      subject,
      body,
      recipients: outcomes,
    });
  }

  let stopped: string | null = null;
  for (const personOutcome of outcomes) {
    if (personOutcome.status !== 'pending') continue;
    if (signal?.aborted) {
      stopped =
        'Delivery stopped during shutdown before this recipient was contacted. Retry explicitly.';
      personOutcome.status = 'failed';
      personOutcome.error = stopped;
      continue;
    }
    const submitted = await submitRecipient(
      claimed.id,
      token,
      outcomes,
      personOutcome,
      subject,
      body,
    );
    if (submitted === 'lost')
      return { error: 'This schedule run changed while it was executing.', status: 409 };
  }
  const status = statusOfOutcomes(outcomes);
  const error = stopped && status !== 'sent' ? stopped : errorOf(status, outcomes);
  return finishRun(claimed, token, schedule, occ, mode, at, {
    status,
    error,
    subject,
    body,
    recipients: outcomes,
  });
}
