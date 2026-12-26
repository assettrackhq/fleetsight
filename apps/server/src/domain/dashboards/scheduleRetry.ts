// The explicit retry endpoint: re-check the live member before touching a stored run, and hand
// the same boundary back to execution under that member's current authorization.
import { and, eq } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { db } from '../../db/client.js';
import { reportSchedule, reportScheduleRun } from '../../db/schema.js';
import { expandStoredDriverSpec } from './driverScopes.js';
import { getSavedReport } from './report.js';
import { currentRetryMember, type ScheduleActor, shownSchedule } from './schedule.js';
import { attemptScheduleBoundary, RETRYABLE } from './scheduleExecution.js';
import { occurrenceFromRow, type ScheduleRunOutcome } from './scheduleProgress.js';
import { shownRun } from './scheduleRuns.js';

/** The explicit retry endpoint: a sent run stays sent and is never sent again. */
export async function retryScheduleRun(
  reportId: string,
  runId: string,
  actor: ScheduleActor | null | undefined,
): Promise<ScheduleRunOutcome> {
  const member = await currentRetryMember(actor);
  if ('error' in member) return { error: member.error, status: member.status };
  const [schedule] = await db
    .select()
    .from(reportSchedule)
    .where(eq(reportSchedule.reportId, reportId))
    .limit(1);
  if (!schedule) return { error: 'no such schedule', status: 404 };
  const [row] = await db
    .select()
    .from(reportScheduleRun)
    .where(and(eq(reportScheduleRun.id, runId), eq(reportScheduleRun.scheduleId, schedule.id)))
    .limit(1);
  if (!row) return { error: 'This schedule run is not in this organisation.', status: 404 };
  const report = await getSavedReport(schedule.reportId);
  if (!report)
    return {
      error: `The saved report for schedule ${schedule.id} is no longer available.`,
      status: 404,
    };
  const allowed = await expandStoredDriverSpec(report.spec, member.role);
  if ('error' in allowed)
    return {
      error: `Retry actor ${member.name} is unauthorized for report ${report.name}: ${allowed.error}`,
      status: 403,
    };
  if (row.status === 'sent') return { run: shownRun(row), schedule: shownSchedule(schedule) };
  if (!RETRYABLE.includes(row.status))
    return { error: 'Only a failed or partially sent run can be retried.', status: 409 };
  const staleCut = new Date(Date.now() - limits.reports.schedule.leaseMs);
  if (row.processingAt && row.processingAt > staleCut)
    return { error: 'This schedule run is already executing.', status: 409 };
  return attemptScheduleBoundary(
    schedule.id,
    occurrenceFromRow(row),
    'retry',
    new Date(),
    undefined,
    actor,
  );
}
