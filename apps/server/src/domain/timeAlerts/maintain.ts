import { instantsOf, wallAt } from '@routly/contract/plain';
import { and, asc, desc, eq, gte, isNotNull, isNull, lt, lte, ne } from 'drizzle-orm';
import { notifyLimits as limits } from '../../config/notifyLimits.js';
import { db } from '../../db/client.js';
import { timeAlert, timeOccurrence } from '../../db/schema.js';
import { installZone } from '../settings/index.js';
import { isScheduledWall, nextSlot, type Slot, slotsBetween } from './calendar.js';
import { insertCurrentBoundary } from './config.js';
import { attemptTimeOccurrence } from './deliver.js';
import { RECIPIENTS_CHANGED_RESULT } from './forget.js';
import { writeOccurrenceAudit } from './trace.js';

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

function slotInZone(wall: string, zone: string): Slot {
  const [instant] = instantsOf(Date.parse(`${wall}:00.000Z`), zone);
  return { wall, instants: instant === undefined ? [] : [instant] };
}

/**
 * A pending boundary stored under the previous organisation zone moves to the current zone's instant
 * for its saved wall. The ordinary overdue, gap and eligible passes then decide whether that instant
 * is still sendable, missed, or future; in-flight rows and finished history stay untouched.
 */
async function reconcilePendingZones(now: Date, zone: string) {
  const pending = await db
    .select({ id: timeOccurrence.id, wall: timeOccurrence.wall })
    .from(timeOccurrence)
    .where(
      and(
        eq(timeOccurrence.status, 'pending'),
        isNull(timeOccurrence.processingAt),
        ne(timeOccurrence.zone, zone),
      ),
    );
  for (const row of pending) {
    const [instant] = slotInZone(row.wall, zone).instants;
    const [moved] = await db
      .update(timeOccurrence)
      .set({
        zone,
        scheduledAt: instant === undefined ? null : new Date(instant),
        updatedAt: now,
      })
      .where(
        and(
          eq(timeOccurrence.id, row.id),
          eq(timeOccurrence.status, 'pending'),
          ne(timeOccurrence.zone, zone),
          isNull(timeOccurrence.processingAt),
        ),
      )
      .returning();
    if (!moved) continue;
    await writeOccurrenceAudit(moved.alertId, moved.id, {
      wall: moved.wall,
      zone: moved.zone,
      status: moved.status,
      result: moved.result,
      recipients: moved.recipients,
    });
  }
}

/** Reconstruction writes missed rows only, even on the first start after a long provider outage. */
async function restoreMissedWalls(now: Date) {
  const zone = await installZone();
  await reconcilePendingZones(now, zone);
  const alerts = await db.select().from(timeAlert).orderBy(asc(timeAlert.id));
  for (const alert of alerts) {
    // A pause prevents automatic delivery but does not make an elapsed unclaimed letter pending
    // forever. It is retryable missed history; no paused future walls are reconstructed.
    if (!alert.enabled) {
      const stopped = await db
        .update(timeOccurrence)
        .set({
          status: 'missed',
          updatedAt: now,
          result:
            'This scheduled boundary passed without automatic mail. Retry explicitly to send its fixed subject and body.',
        })
        .where(
          and(
            eq(timeOccurrence.alertId, alert.id),
            eq(timeOccurrence.status, 'pending'),
            lte(timeOccurrence.scheduledAt, now),
            isNull(timeOccurrence.processingAt),
          ),
        )
        .returning();
      for (const row of stopped)
        await writeOccurrenceAudit(row.alertId, row.id, {
          wall: row.wall,
          zone: row.zone,
          status: row.status,
          result: row.result,
        });
      continue;
    }
    const changed = await db
      .select({ wall: timeOccurrence.wall, updatedAt: timeOccurrence.updatedAt })
      .from(timeOccurrence)
      .where(
        and(
          eq(timeOccurrence.alertId, alert.id),
          eq(timeOccurrence.status, 'cancelled'),
          eq(timeOccurrence.result, RECIPIENTS_CHANGED_RESULT),
        ),
      );
    for (const row of changed) {
      // Recipient removal timestamps its alert update and cancellations together. A later save,
      // including one that enables an automatically paused alert, supersedes that reconstruction.
      if (row.updatedAt < alert.updatedAt) continue;
      // A recipient cancellation is reconstructable only while the saved wall still matches the
      // alert's current clock and weekdays; a later schedule edit keeps that old wall cancelled.
      if (!isScheduledWall(alert, row.wall)) continue;
      // Re-evaluate the saved wall in the current zone: a zone edit can move an old elapsed wall
      // into the future or a former future wall into the past before recipients were restored.
      const slot = slotInZone(row.wall, zone);
      const localNow = new Date(wallAt(now.getTime(), zone)).toISOString().slice(0, 16);
      const instant = slot.instants[0];
      const elapsed = instant === undefined ? row.wall <= localNow : instant <= now.getTime();
      await insertCurrentBoundary(alert, slot, elapsed ? 'missed' : 'pending', now, true);
    }
    const [last] = await db
      .select({ wall: timeOccurrence.wall, at: timeOccurrence.scheduledAt })
      .from(timeOccurrence)
      .where(and(eq(timeOccurrence.alertId, alert.id), ne(timeOccurrence.status, 'cancelled')))
      .orderBy(desc(timeOccurrence.wall))
      .limit(1);
    const clock = { wallTime: alert.wallTime, days: alert.days, zone };
    if (last) {
      // Compare actual candidate instants: the first repeated instant may be past while the saved
      // wall for the next repeat remains in the future. A gap is a calendar wall, never an instant.
      const anchor = last.at ? last.at.toISOString() : `${last.wall}:00.000Z`;
      for (const slot of slotsBetween(clock, anchor, now.getTime()))
        await insertCurrentBoundary(alert, slot, 'missed', now);
      const next = nextSlot(clock, now.getTime());
      if (next) await insertCurrentBoundary(alert, next, 'pending', now, true);
    } else {
      const next = nextSlot(clock, now.getTime());
      if (next) await insertCurrentBoundary(alert, next, 'pending', now, true);
    }
  }
}

async function reconcile(now: Date, signal?: AbortSignal) {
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
      status: row.status,
      result: row.result,
    });
  // A gap has no eligible instant. Reconcile its continuation in this same tick rather than wait
  // for the next timer; this also restores a future wall after every normal due/missed pass.
  const active = await db.select().from(timeAlert).where(eq(timeAlert.enabled, true));
  const zone = await installZone();
  for (const alert of active) {
    if (signal?.aborted) return;
    const next = nextSlot({ wallTime: alert.wallTime, days: alert.days, zone }, now.getTime());
    if (next) await insertCurrentBoundary(alert, next, 'pending', now);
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
  for (const row of eligible) {
    if (signal?.aborted) return;
    await attemptTimeOccurrence(row.id, 'due', now, () => {}, signal);
  }
}

/** Called inside one organisation scope by the job. */
export const maintainTimeAlerts = async (now = new Date(), signal?: AbortSignal): Promise<void> =>
  reconcile(now, signal);
