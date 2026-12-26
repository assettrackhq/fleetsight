// Shared progress helpers for one schedule run: advance the schedule's persisted next boundary,
// finalize under the claim token, and hold the claim row lock through each provider exchange.
import type {
  ReportRecipientOutcome,
  ReportRunStatus,
  ReportSchedule,
  ReportScheduleRun,
} from '@routly/contract';
import { and, eq } from 'drizzle-orm';
import { db } from '../../db/client.js';
import {
  type ReportScheduleRow,
  type ReportScheduleRunRow,
  reportSchedule,
  reportScheduleRun,
} from '../../db/schema.js';
import { writeAudit } from '../../infra/audit.js';
import { sendMailDetailed } from '../../infra/mail.js';
import { installZone } from '../settings/index.js';
import { shownSchedule } from './schedule.js';
import {
  nextBoundary,
  occurrenceOf,
  type ScheduleClock,
  type ScheduleOccurrence,
} from './scheduleBoundary.js';
import { failureSummary } from './scheduleRecipients.js';
import { shownRun } from './scheduleRuns.js';
import { movePendingRuns } from './scheduleZones.js';

export type ScheduleRunOutcome =
  { run: ReportScheduleRun; schedule: ReportSchedule } | { error: string; status: number };

export function clockOf(schedule: {
  cadence: ReportScheduleRow['cadence'];
  atTime: string;
  dayOfWeek: number | null;
  dayOfMonth: number | null;
  zone: string;
}): ScheduleClock {
  return {
    cadence: schedule.cadence,
    atTime: schedule.atTime,
    dayOfWeek: schedule.dayOfWeek,
    dayOfMonth: schedule.dayOfMonth,
    zone: schedule.zone,
  };
}

export function occurrenceFromRow(row: ReportScheduleRunRow): ScheduleOccurrence {
  const historical = occurrenceOf(
    {
      cadence: row.cadence,
      atTime: '00:00',
      dayOfWeek: null,
      dayOfMonth: null,
      zone: row.zone,
    },
    { wall: row.wall, at: row.scheduledAt, dst: row.dst },
  );
  return {
    ...historical,
    boundaryKey: row.boundaryKey,
    from: new Date(row.periodFrom),
    to: new Date(row.periodTo),
  };
}

export async function advanceNextBoundary(
  schedule: Pick<
    ReportScheduleRow,
    'id' | 'cadence' | 'atTime' | 'dayOfWeek' | 'dayOfMonth' | 'zone' | 'nextWall'
  >,
  at: Date,
  expectedWall: string,
): Promise<ReportScheduleRow | null> {
  const zone = await installZone();
  const ready = await movePendingRuns(at, schedule.id, zone);
  const next = nextBoundary(
    { ...clockOf(schedule), zone: ready ? zone : schedule.zone },
    at.getTime(),
  );
  const [updated] = await db
    .update(reportSchedule)
    .set({
      ...(ready ? { zone } : {}),
      nextRunAt: next?.at ?? null,
      nextWall: next?.wall ?? null,
      nextDst: next?.dst ?? null,
      updatedAt: at,
    })
    .where(
      and(
        eq(reportSchedule.id, schedule.id),
        eq(reportSchedule.enabled, true),
        eq(reportSchedule.nextWall, expectedWall),
      ),
    )
    .returning();
  return updated ?? null;
}

export async function finishRun(
  row: ReportScheduleRunRow,
  token: string,
  schedule: ReportScheduleRow,
  occurrence: ScheduleOccurrence,
  mode: 'due' | 'retry',
  at: Date,
  fields: {
    status: ReportRunStatus;
    error: string | null;
    subject?: string;
    body?: string;
    recipients?: ReportRecipientOutcome[];
  },
): Promise<ScheduleRunOutcome> {
  // A changed organisation zone must use the real finish instant after provider exchanges. Old
  // claim time cannot decide whether the next local wall already passed in that new zone.
  const finishedAt = (await installZone()) === schedule.zone ? at : new Date();
  const [done] = await db
    .update(reportScheduleRun)
    .set({
      ...fields,
      processingAt: null,
      processingToken: null,
      tries: row.tries + 1,
      updatedAt: finishedAt,
    })
    .where(and(eq(reportScheduleRun.id, row.id), eq(reportScheduleRun.processingToken, token)))
    .returning();
  if (!done) return { error: 'This schedule run changed while it was executing.', status: 409 };
  const [updated] = await db
    .update(reportSchedule)
    .set({
      lastRunAt: finishedAt,
      lastStatus: done.status,
      lastError: done.error,
      lastRunId: done.id,
      updatedAt: finishedAt,
    })
    .where(eq(reportSchedule.id, row.scheduleId))
    .returning();
  if (!updated)
    return { error: 'The schedule was removed while its run was executing.', status: 404 };
  const advanced =
    mode === 'due' && schedule.enabled
      ? await advanceNextBoundary(schedule, finishedAt, occurrence.wall)
      : null;
  await writeAudit({
    actorKind: 'alert',
    actorId: schedule.id,
    actorName: 'Report schedule',
    action: 'report.schedule.run',
    target: done.id,
    detail: {
      reportId: schedule.reportId,
      boundaryKey: occurrence.boundaryKey,
      wall: occurrence.wall,
      zone: row.zone,
      status: done.status,
      error: done.error,
      recipients: done.recipients.map((one) => ({
        userId: one.userId,
        status: one.status,
        providerAttempted: one.providerAttempted,
      })),
    },
  });
  return { run: shownRun(done), schedule: shownSchedule(advanced ?? updated) };
}

export async function submitRecipient(
  runId: string,
  token: string,
  outcomes: ReportRecipientOutcome[],
  person: ReportRecipientOutcome,
  subject: string,
  body: string,
): Promise<'done' | 'lost'> {
  // Hold the run row lock from ownership check through the provider exchange and its saved
  // outcome, so stale-claim recovery cannot race a former sender into a duplicate contact.
  return db.transaction(async (tx) => {
    const [owned] = await tx
      .select({ id: reportScheduleRun.id })
      .from(reportScheduleRun)
      .where(and(eq(reportScheduleRun.id, runId), eq(reportScheduleRun.processingToken, token)))
      .for('update');
    if (!owned) return 'lost';
    const moment = new Date();
    await tx
      .update(reportScheduleRun)
      .set({ processingAt: moment, updatedAt: moment })
      .where(eq(reportScheduleRun.id, runId));
    let sent: { sent: boolean; attempted: boolean; detail?: string };
    try {
      sent = await sendMailDetailed({ to: person.email, subject, text: body });
    } catch {
      sent = {
        sent: false,
        attempted: false,
        detail: 'The mail provider returned no delivery result. Retry this recipient.',
      };
    }
    person.providerAttempted = Boolean(person.providerAttempted || sent.attempted || sent.sent);
    person.outcome = {
      sent: sent.sent,
      attempted: sent.attempted,
      ...(sent.detail === undefined ? {} : { detail: sent.detail }),
    };
    person.status = sent.sent ? 'sent' : 'failed';
    person.error = sent.sent
      ? undefined
      : (sent.detail ?? 'The mail provider refused delivery. Retry this recipient.');
    await tx
      .update(reportScheduleRun)
      .set({ recipients: outcomes, updatedAt: new Date() })
      .where(eq(reportScheduleRun.id, runId));
    return 'done';
  });
}

export function errorOf(
  status: ReportRunStatus,
  outcomes: ReportRecipientOutcome[],
): string | null {
  if (status === 'sent') return null;
  if (outcomes.length === 0) return failureSummary(outcomes);
  if (status === 'partial') {
    const sent = outcomes.filter((one) => one.status === 'sent').length;
    return `${sent} of ${outcomes.length} recipients were accepted by the provider; ${outcomes.length - sent} were not.`;
  }
  return failureSummary(outcomes);
}
