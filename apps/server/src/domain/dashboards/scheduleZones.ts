// The organisation's IANA zone is the source of truth for every schedule boundary. After a zone
// change a pending saved wall and its pending run move to the new zone's instant for that same
// wall, never holding the old zone's hour; the ordinary overdue, gap and due passes then decide
// whether that instant is still deliverable, missed or future.
import type { ReportScheduleCadence, ReportScheduleDst } from '@routly/contract';
import { instantsOf } from '@routly/contract/plain';
import { and, eq, isNull, ne, sql } from 'drizzle-orm';
import { db, violatedUnique } from '../../db/client.js';
import { type ReportScheduleRunRow, reportSchedule, reportScheduleRun } from '../../db/schema.js';
import { writeAudit } from '../../infra/audit.js';
import { nextBoundary, occurrenceOf } from './scheduleBoundary.js';

type WallSlot = { at: Date | null; dst: ReportScheduleDst };

function slotInZone(wall: string, zone: string): WallSlot {
  const instants = instantsOf(Date.parse(`${wall}:00.000Z`), zone);
  return {
    at: instants[0] === undefined ? null : new Date(instants[0]),
    dst: instants.length === 0 ? 'gap' : instants.length > 1 ? 'repeated' : 'normal',
  };
}

/** Only the persisted report boundary identity may turn a unique violation into reconciliation. */
export function isBoundaryCollision(error: unknown): boolean {
  return violatedUnique(error) === 'report_schedule_run_boundary';
}

/** A live sender and its row lock keep the original report-period snapshot until it finishes. */
export async function movePendingRuns(
  now: Date,
  scheduleId: string,
  zone: string,
): Promise<boolean> {
  const pending = await db
    .select()
    .from(reportScheduleRun)
    .where(
      and(
        eq(reportScheduleRun.scheduleId, scheduleId),
        eq(reportScheduleRun.status, 'pending'),
        ne(reportScheduleRun.zone, zone),
      ),
    );
  let ready = true;
  for (const row of pending) {
    if (row.processingAt || row.processingToken) {
      ready = false;
      continue;
    }
    // Until an old-key sender stops holding its row lock, this schedule must keep using that
    // occurrence: reconcileOccurrences does not inspect the sending row before its next claim.
    const slot = slotInZone(row.wall, zone);
    const occurrence = occurrenceOf(
      {
        cadence: row.cadence as ReportScheduleCadence,
        atTime: row.wall.slice(11),
        dayOfWeek: null,
        dayOfMonth: null,
        zone,
      },
      { wall: row.wall, at: slot.at, dst: slot.dst },
    );
    let moved: ReportScheduleRunRow | undefined;
    try {
      [moved] = await db
        .update(reportScheduleRun)
        .set({
          boundaryKey: occurrence.boundaryKey,
          zone,
          scheduledAt: slot.at,
          dst: slot.dst,
          periodFrom: occurrence.from.toISOString(),
          periodTo: occurrence.to.toISOString(),
          updatedAt: now,
        })
        .where(
          and(
            eq(reportScheduleRun.id, row.id),
            eq(reportScheduleRun.boundaryKey, row.boundaryKey),
            eq(reportScheduleRun.status, 'pending'),
            isNull(reportScheduleRun.processingAt),
            isNull(reportScheduleRun.processingToken),
            ne(reportScheduleRun.zone, zone),
          ),
        )
        .returning();
    } catch (error) {
      if (!isBoundaryCollision(error)) throw error;
    }
    if (moved) {
      await writeAudit({
        actorKind: 'alert',
        actorId: row.scheduleId,
        actorName: 'Report schedule',
        action: 'report.schedule.zone',
        target: moved.id,
        detail: {
          reportId: row.reportId,
          scheduleId: row.scheduleId,
          wall: row.wall,
          previousZone: row.zone,
          zone,
          scheduledAt: occurrence.scheduledAt?.toISOString() ?? null,
          dst: occurrence.dst,
          reason: 'organization_zone_changed',
        },
      });
    } else {
      const [discarded] = await discardDuplicate(row, occurrence.boundaryKey);
      if (!discarded) ready = false;
    }
  }
  return ready;
}

/** A collision means the new boundary already exists. Remove only this unclaimed, undelivered
 * duplicate; conditional deletion cannot take a row whose claim started after the zone sweep. */
function discardDuplicate(row: ReportScheduleRunRow, key: string) {
  return db
    .delete(reportScheduleRun)
    .where(
      and(
        eq(reportScheduleRun.id, row.id),
        eq(reportScheduleRun.boundaryKey, row.boundaryKey),
        eq(reportScheduleRun.status, 'pending'),
        isNull(reportScheduleRun.processingAt),
        isNull(reportScheduleRun.processingToken),
        sql`exists (select 1 from report_schedule_run twin where twin.schedule_id = ${row.scheduleId} and twin.boundary_key = ${key})`,
      ),
    )
    .returning({ id: reportScheduleRun.id });
}

export async function reconcileScheduleZones(now: Date, zone: string): Promise<void> {
  const changed = await db.select().from(reportSchedule).where(ne(reportSchedule.zone, zone));
  for (const row of changed) {
    if (!(await movePendingRuns(now, row.id, zone))) continue;
    let nextWall = row.nextWall;
    let nextRunAt = row.nextRunAt;
    let nextDst = row.nextDst;
    if (row.enabled && nextWall) {
      const slot = slotInZone(nextWall, zone);
      nextRunAt = slot.at;
      nextDst = slot.dst;
    } else if (row.enabled) {
      const next = nextBoundary(
        {
          cadence: row.cadence,
          atTime: row.atTime,
          dayOfWeek: row.dayOfWeek,
          dayOfMonth: row.dayOfMonth,
          zone,
        },
        now.getTime(),
      );
      nextWall = next?.wall ?? null;
      nextRunAt = next?.at ?? null;
      nextDst = next?.dst ?? null;
    }
    const [moved] = await db
      .update(reportSchedule)
      .set({ zone, nextWall, nextRunAt, nextDst, updatedAt: now })
      .where(and(eq(reportSchedule.id, row.id), ne(reportSchedule.zone, zone)))
      .returning();
    if (!moved) continue;
    await writeAudit({
      actorKind: 'alert',
      actorId: moved.id,
      actorName: 'Report schedule',
      action: 'report.schedule.zone',
      target: moved.id,
      detail: {
        reportId: moved.reportId,
        previousZone: row.zone,
        zone: moved.zone,
        wall: moved.nextWall,
        scheduledAt: moved.nextRunAt?.toISOString() ?? null,
        dst: moved.nextDst,
        reason: 'organization_zone_changed',
      },
    });
  }
}
