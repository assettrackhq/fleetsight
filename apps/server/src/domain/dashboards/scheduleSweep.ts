// The scheduler sweep: recover expired claims without repeating a provider exchange, turn elapsed
// pending boundaries of paused schedules or beyond the dispatch window into explicit retry history,
// and execute due enabled boundaries once each while keeping the schedule's next boundary current.
import { wallAt } from '@routly/contract/plain';
import { and, asc, eq, isNotNull, isNull, lt } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { db } from '../../db/client.js';
import {
  type ReportScheduleRow,
  type ReportScheduleRunRow,
  reportSchedule,
  reportScheduleRun,
} from '../../db/schema.js';
import { writeAudit } from '../../infra/audit.js';
import { installZone } from '../settings/index.js';
import { type NextBoundary, occurrenceOf, type ScheduleOccurrence } from './scheduleBoundary.js';
import { attemptScheduleBoundary } from './scheduleExecution.js';
import { advanceNextBoundary, clockOf } from './scheduleProgress.js';
import { statusOfOutcomes } from './scheduleRecipients.js';
import { findOrCreateRun } from './scheduleRuns.js';
import { reconcileScheduleZones } from './scheduleZones.js';

const STALE_CLAIM =
  'Execution was interrupted and the provider outcome may be unknown. Review saved recipient outcomes before explicitly retrying; anyone marked sent will not be contacted again.';
const PAUSED_BOUNDARY =
  'The schedule was paused before this boundary ran. No mail was sent; retry explicitly to send its fixed report.';
const OVERDUE_BOUNDARY =
  'This scheduled boundary passed without automatic delivery. No mail was sent; retry explicitly to send its fixed report.';
const GAP_BOUNDARY =
  'This local wall time does not exist in the organisation time zone. No report was sent automatically; retry explicitly to send the report.';

const wallNow = (now: Date, zone: string): string =>
  new Date(wallAt(now.getTime(), zone)).toISOString().slice(0, 16);

async function recoverStaleClaims(now: Date): Promise<void> {
  const leaseCut = new Date(now.getTime() - limits.reports.schedule.leaseMs);
  const stale = await db
    .select()
    .from(reportScheduleRun)
    .where(
      and(
        isNotNull(reportScheduleRun.processingAt),
        isNotNull(reportScheduleRun.processingToken),
        lt(reportScheduleRun.processingAt, leaseCut),
      ),
    );
  for (const row of stale) {
    const status = statusOfOutcomes(row.recipients);
    const error = status === 'sent' ? null : STALE_CLAIM;
    const [done] = await db
      .update(reportScheduleRun)
      .set({
        status,
        error,
        processingAt: null,
        processingToken: null,
        tries: row.tries + 1,
        updatedAt: now,
      })
      .where(
        and(
          eq(reportScheduleRun.id, row.id),
          eq(reportScheduleRun.processingToken, row.processingToken ?? ''),
          lt(reportScheduleRun.processingAt, leaseCut),
        ),
      )
      .returning();
    if (!done) continue;
    await db
      .update(reportSchedule)
      .set({
        lastRunAt: now,
        lastStatus: done.status,
        lastError: done.error,
        lastRunId: done.id,
        updatedAt: now,
      })
      .where(eq(reportSchedule.id, row.scheduleId));
    await writeAudit({
      actorKind: 'alert',
      actorId: row.scheduleId,
      actorName: 'Report schedule',
      action: 'report.schedule.run',
      target: done.id,
      detail: {
        reportId: row.reportId,
        boundaryKey: row.boundaryKey,
        wall: row.wall,
        zone: row.zone,
        status: done.status,
        error: done.error,
        reason: 'expired_claim',
        recipients: done.recipients.map((one) => ({
          userId: one.userId,
          status: one.status,
          providerAttempted: one.providerAttempted,
        })),
      },
    });
  }
}

async function failPendingRow(
  row: ReportScheduleRunRow,
  error: string,
  now: Date,
): Promise<boolean> {
  const [done] = await db
    .update(reportScheduleRun)
    .set({
      status: 'failed',
      error,
      subject: row.subject || 'Scheduled report failed',
      processingAt: null,
      processingToken: null,
      tries: row.tries + 1,
      updatedAt: now,
    })
    .where(
      and(
        eq(reportScheduleRun.id, row.id),
        eq(reportScheduleRun.status, 'pending'),
        isNull(reportScheduleRun.processingAt),
      ),
    )
    .returning();
  if (!done) return false;
  await db
    .update(reportSchedule)
    .set({
      lastRunAt: now,
      lastStatus: 'failed',
      lastError: error,
      lastRunId: done.id,
      updatedAt: now,
    })
    .where(eq(reportSchedule.id, row.scheduleId));
  await writeAudit({
    actorKind: 'alert',
    actorId: row.scheduleId,
    actorName: 'Report schedule',
    action: 'report.schedule.run',
    target: done.id,
    detail: {
      reportId: row.reportId,
      boundaryKey: row.boundaryKey,
      wall: row.wall,
      zone: row.zone,
      status: 'failed',
      error,
      reason: 'boundary_not_dispatched',
    },
  });
  return true;
}

async function failPendingRows(now: Date): Promise<void> {
  const schedules = new Map((await db.select().from(reportSchedule)).map((one) => [one.id, one]));
  const pending = await db
    .select()
    .from(reportScheduleRun)
    .where(and(eq(reportScheduleRun.status, 'pending'), isNull(reportScheduleRun.processingAt)));
  for (const row of pending) {
    const schedule = schedules.get(row.scheduleId);
    if (!schedule) continue;
    let reason: string | null = null;
    if (row.scheduledAt === null) {
      if (row.wall <= wallNow(now, row.zone)) reason = GAP_BOUNDARY;
    } else if (!schedule.enabled) {
      if (row.scheduledAt <= now) reason = PAUSED_BOUNDARY;
    } else if (row.scheduledAt.getTime() <= now.getTime() - limits.reports.schedule.latestMs) {
      reason = OVERDUE_BOUNDARY;
    }
    if (reason) await failPendingRow(row, reason, now);
  }
}

type DueBoundary = {
  boundary: NextBoundary;
  occurrence: ScheduleOccurrence;
  gap: boolean;
};

function dueBoundary(schedule: ReportScheduleRow, now: Date): DueBoundary | null {
  if (!schedule.nextWall) return null;
  const clock = clockOf(schedule);
  if (schedule.nextDst === 'gap' || schedule.nextRunAt === null) {
    if (schedule.nextWall > wallNow(now, schedule.zone)) return null;
    const boundary: NextBoundary = {
      wall: schedule.nextWall,
      at: null,
      dst: 'gap',
    };
    return { boundary, occurrence: occurrenceOf(clock, boundary), gap: true };
  }
  if (schedule.nextRunAt.getTime() > now.getTime()) return null;
  const boundary: NextBoundary = {
    wall: schedule.nextWall,
    at: schedule.nextRunAt,
    dst: schedule.nextDst ?? 'normal',
  };
  return { boundary, occurrence: occurrenceOf(clock, boundary), gap: false };
}

async function failBoundary(
  schedule: ReportScheduleRow,
  occurrence: ScheduleOccurrence,
  error: string,
  now: Date,
): Promise<boolean> {
  const row = await findOrCreateRun(schedule, occurrence);
  if (row.status !== 'pending' || row.processingAt) return false;
  return failPendingRow(row, error, now);
}

async function processSchedule(scheduleId: string, now: Date, signal?: AbortSignal) {
  for (let step = 0; step < limits.reports.schedule.mostCatchUp; step++) {
    if (signal?.aborted) return;
    const [schedule] = await db
      .select()
      .from(reportSchedule)
      .where(eq(reportSchedule.id, scheduleId))
      .limit(1);
    if (!schedule?.enabled) return;
    const due = dueBoundary(schedule, now);
    if (!due) return;
    const [existing] = await db
      .select()
      .from(reportScheduleRun)
      .where(
        and(
          eq(reportScheduleRun.scheduleId, schedule.id),
          eq(reportScheduleRun.boundaryKey, due.occurrence.boundaryKey),
        ),
      )
      .limit(1);
    if (existing && existing.status !== 'pending') {
      const advanced = await advanceNextBoundary(schedule, now, due.occurrence.wall);
      if (!advanced) return;
      continue;
    }
    if (existing?.processingAt) return;
    if (due.gap) {
      if (!(await failBoundary(schedule, due.occurrence, GAP_BOUNDARY, now))) return;
      const advanced = await advanceNextBoundary(schedule, now, due.occurrence.wall);
      if (!advanced) return;
      continue;
    }
    const scheduled = due.boundary.at?.getTime() ?? now.getTime();
    if (scheduled < now.getTime() - limits.reports.schedule.latestMs) {
      if (!(await failBoundary(schedule, due.occurrence, OVERDUE_BOUNDARY, now))) return;
      const advanced = await advanceNextBoundary(schedule, now, due.occurrence.wall);
      if (!advanced) return;
      continue;
    }
    const outcome = await attemptScheduleBoundary(schedule.id, due.occurrence, 'due', now, signal);
    if ('error' in outcome || outcome.run.status === 'pending') return;
  }
}

/** Called inside one live organisation scope by the job. */
export async function maintainReportSchedules(
  now = new Date(),
  signal?: AbortSignal,
): Promise<void> {
  const zone = await installZone();
  await reconcileScheduleZones(now, zone);
  await recoverStaleClaims(now);
  await failPendingRows(now);
  const enabled = await db
    .select({ id: reportSchedule.id })
    .from(reportSchedule)
    .where(eq(reportSchedule.enabled, true))
    .orderBy(asc(reportSchedule.id));
  for (const { id } of enabled) {
    if (signal?.aborted) return;
    await processSchedule(id, now, signal);
  }
}
