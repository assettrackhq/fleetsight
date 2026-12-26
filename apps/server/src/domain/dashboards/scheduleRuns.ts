// The durable boundary history of a saved report schedule. Each row keeps the rendered subject and
// body and every recipient's raw provider outcome, so a restart can tell accepted from unsent.
import type { ReportScheduleRun } from '@routly/contract';
import { and, desc, eq, isNull, lt, ne, sql } from 'drizzle-orm';
import { deleteInBites } from '../../db/bites.js';
import { db } from '../../db/client.js';
import {
  type ReportScheduleRow,
  type ReportScheduleRunRow,
  reportScheduleRun,
} from '../../db/schema.js';
import { newId } from '../../infra/id.js';
import type { ScheduleOccurrence } from './scheduleBoundary.js';

export function shownRun(row: ReportScheduleRunRow): ReportScheduleRun {
  return {
    id: row.id,
    scheduleId: row.scheduleId,
    reportId: row.reportId,
    cadence: row.cadence,
    zone: row.zone,
    boundaryKey: row.boundaryKey,
    wall: row.wall,
    scheduledAt: row.scheduledAt?.toISOString() ?? null,
    dst: row.dst,
    from: new Date(row.periodFrom).toISOString(),
    to: new Date(row.periodTo).toISOString(),
    status: row.status,
    error: row.error,
    subject: row.subject,
    body: row.body,
    recipients: row.recipients,
    tries: row.tries,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listScheduleRuns(reportId: string): Promise<ReportScheduleRun[]> {
  const rows = await db
    .select()
    .from(reportScheduleRun)
    .where(eq(reportScheduleRun.reportId, reportId))
    .orderBy(desc(reportScheduleRun.createdAt), desc(reportScheduleRun.id));
  return rows.map(shownRun);
}

export async function findOrCreateRun(
  schedule: ReportScheduleRow,
  occurrence: ScheduleOccurrence,
): Promise<ReportScheduleRunRow> {
  const found = await db
    .select()
    .from(reportScheduleRun)
    .where(
      and(
        eq(reportScheduleRun.scheduleId, schedule.id),
        eq(reportScheduleRun.boundaryKey, occurrence.boundaryKey),
      ),
    )
    .limit(1);
  if (found[0]) return found[0];
  const [created] = await db
    .insert(reportScheduleRun)
    .values({
      id: newId(),
      scheduleId: schedule.id,
      reportId: schedule.reportId,
      cadence: schedule.cadence,
      zone: schedule.zone,
      boundaryKey: occurrence.boundaryKey,
      wall: occurrence.wall,
      scheduledAt: occurrence.scheduledAt,
      dst: occurrence.dst,
      periodFrom: occurrence.from.toISOString(),
      periodTo: occurrence.to.toISOString(),
      status: 'pending',
      subject: '',
      body: '',
      recipients: [],
      tries: 0,
    })
    .onConflictDoNothing()
    .returning();
  if (created) return created;
  const [raced] = await db
    .select()
    .from(reportScheduleRun)
    .where(
      and(
        eq(reportScheduleRun.scheduleId, schedule.id),
        eq(reportScheduleRun.boundaryKey, occurrence.boundaryKey),
      ),
    )
    .limit(1);
  if (!raced) throw new Error('schedule run disappeared while creating its boundary');
  return raced;
}

/** Drops terminal boundary history past retention, in bounded bites; active claims and pending
 * boundaries are never taken by the retention pass. */
export const dropScheduleRunsBefore = (cut: Date): Promise<number> =>
  deleteInBites(
    (bite) => sql`
      delete from ${reportScheduleRun} where ${reportScheduleRun.id} in (
        select id from ${reportScheduleRun}
        where ${lt(reportScheduleRun.createdAt, cut)}
          and ${ne(reportScheduleRun.status, 'pending')}
          and ${isNull(reportScheduleRun.processingAt)}
        limit ${bite}
      )`,
  );
