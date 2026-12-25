import type { TimeAlert, TimeOccurrence } from '@routly/contract';
import { and, asc, count, desc, eq, isNotNull, lte } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { timeAlert, timeOccurrence } from '../../db/schema.js';
import { installZone } from '../settings/index.js';

export async function timeOccurrenceFor(id: string) {
  const [row] = await db.select().from(timeOccurrence).where(eq(timeOccurrence.id, id));
  return row ?? null;
}
export function shownOccurrence(row: typeof timeOccurrence.$inferSelect): TimeOccurrence {
  return {
    id: row.id,
    alertId: row.alertId,
    alertName: row.alertName,
    zone: row.zone,
    wall: row.wall,
    scheduledAt: row.scheduledAt?.toISOString() ?? null,
    status: row.status,
    subject: row.subject,
    body: row.body,
    recipients: row.recipients.map(({ providerAttempted: _internal, ...recipient }) => recipient),
    result: row.result,
    tries: row.tries,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
async function nextAt(row: typeof timeAlert.$inferSelect): Promise<Date | null> {
  if (!row.enabled) return null;
  const [pending] = await db
    .select({ at: timeOccurrence.scheduledAt })
    .from(timeOccurrence)
    .where(
      and(
        eq(timeOccurrence.alertId, row.id),
        eq(timeOccurrence.status, 'pending'),
        isNotNull(timeOccurrence.scheduledAt),
      ),
    )
    .orderBy(asc(timeOccurrence.scheduledAt))
    .limit(1);
  return pending?.at ?? null;
}
async function lastAt(id: string, at: Date): Promise<Date | null> {
  const [row] = await db
    .select({ at: timeOccurrence.scheduledAt })
    .from(timeOccurrence)
    .where(and(eq(timeOccurrence.alertId, id), lte(timeOccurrence.scheduledAt, at)))
    .orderBy(desc(timeOccurrence.scheduledAt))
    .limit(1);
  return row?.at ?? null;
}
export async function readTimeAlerts(at = new Date()): Promise<{ alerts: TimeAlert[] }> {
  const rows = await db.select().from(timeAlert).orderBy(asc(timeAlert.name));
  const zone = await installZone();
  return {
    alerts: await Promise.all(
      rows.map(async (row) => ({
        id: row.id,
        name: row.name,
        wallTime: row.wallTime,
        days: row.days,
        zone,
        subject: row.subject,
        body: row.body,
        recipientIds: row.recipientIds,
        enabled: row.enabled,
        nextAt: (await nextAt(row))?.toISOString() ?? null,
        lastAt: (await lastAt(row.id, at))?.toISOString() ?? null,
        createdBy: row.createdBy,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      })),
    ),
  };
}
export async function readTimeAlert(id: string, at = new Date()): Promise<TimeAlert | null> {
  return (await readTimeAlerts(at)).alerts.find((one) => one.id === id) ?? null;
}
export async function listTimeOccurrences(alertId: string | null, page: number, pageSize: number) {
  const where = alertId ? eq(timeOccurrence.alertId, alertId) : undefined;
  const [{ value: total = 0 } = { value: 0 }] = await db
    .select({ value: count() })
    .from(timeOccurrence)
    .where(where);
  const rows = await db
    .select()
    .from(timeOccurrence)
    .where(where)
    .orderBy(desc(timeOccurrence.wall), desc(timeOccurrence.id))
    .offset((page - 1) * pageSize)
    .limit(pageSize);
  return { occurrences: rows.map(shownOccurrence), total, page, pageSize };
}
