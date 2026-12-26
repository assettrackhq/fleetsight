// The organisation's IANA zone is the source of truth for every schedule boundary. After a zone
// change a pending saved wall and its pending run move to the new zone's instant for that same
// wall, never holding the old zone's hour; the ordinary overdue, gap and due passes then decide
// whether that instant is still deliverable, missed or future.
import type { ReportScheduleCadence, ReportScheduleDst } from '@routly/contract';
import { instantsOf } from '@routly/contract/plain';
import { and, eq, isNull, ne } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { reportSchedule, reportScheduleRun } from '../../db/schema.js';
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

async function movePendingRuns(now: Date, zone: string): Promise<void> {
  const pending = await db
    .select()
    .from(reportScheduleRun)
    .where(
      and(
        eq(reportScheduleRun.status, 'pending'),
        isNull(reportScheduleRun.processingAt),
        ne(reportScheduleRun.zone, zone),
      ),
    );
  for (const row of pending) {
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
    const [moved] = await db
      .update(reportScheduleRun)
      .set({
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
          eq(reportScheduleRun.status, 'pending'),
          isNull(reportScheduleRun.processingAt),
          ne(reportScheduleRun.zone, zone),
        ),
      )
      .returning();
    if (!moved) continue;
    await writeAudit({
      actorKind: 'alert',
      actorId: row.scheduleId,
      actorName: 'Report schedule',
      action: 'report.schedule.zone',
      target: moved.id,
      detail: {
        reportId: moved.reportId,
        scheduleId: moved.scheduleId,
        wall: moved.wall,
        previousZone: row.zone,
        zone: moved.zone,
        scheduledAt: moved.scheduledAt?.toISOString() ?? null,
        dst: moved.dst,
        reason: 'organization_zone_changed',
      },
    });
  }
}

export async function reconcileScheduleZones(now: Date, zone: string): Promise<void> {
  const changed = await db.select().from(reportSchedule).where(ne(reportSchedule.zone, zone));
  for (const row of changed) {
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
  await movePendingRuns(now, zone);
}
