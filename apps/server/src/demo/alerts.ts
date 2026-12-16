// The stand's alerts. An install starts with none, so the demo makes its own by name, through the
// same save a person's form uses, and has them answer the fortnight it has just filled.
import type { AlertBody, Level } from '@fleetsight-core/contract';
import { asc, eq, inArray } from 'drizzle-orm';
import { SECOND_MS } from '../config/time.js';
import { db } from '../db/client.js';
import { alert, event } from '../db/schema.js';
import { fireMoments, listAlerts, runFirings, saveAlert } from '../domain/alerts/index.js';
import { stateAt } from '../domain/ingest/index.js';

/// Every type the demo's cameras raise, under the level a fleet manager would likely give it.
const ALERTS: { name: string; level: Level; types: string[] }[] = [
  { name: 'Harsh driving', level: 'low', types: ['harsh_brake', 'harsh_accel', 'harsh_corner'] },
  { name: 'Overspeed alarms', level: 'medium', types: ['overspeed'] },
  { name: 'Distracted driver', level: 'high', types: ['distraction', 'phone_use', 'no_seatbelt'] },
  {
    name: 'Fatigue and collisions',
    level: 'critical',
    types: ['fatigue', 'forward_collision', 'lens_blocked'],
  },
];

/**
 * Makes the alerts a second fill finds already made, then answers the stand's stored events with
 * them, each at its own time. An alert hears only what happens after it was made, and only while it
 * is news, so the alerts are dated from the stand's first day and every event fired a second after
 * it happened: what a fleet with these alerts all fortnight would have on its board.
 */
export async function answerWithAlerts(since: Date, vehicleIds: string[]): Promise<void> {
  const made = new Map((await listAlerts()).map((one) => [one.name, one.id]));
  const ids: string[] = [];
  for (const { name, level, types } of ALERTS) {
    const found = made.get(name);
    if (found) {
      ids.push(found);
      continue;
    }
    const body: AlertBody = {
      name,
      level,
      trigger: { kind: 'event', types },
      edges: ['start'],
      actions: [{ kind: 'task', assignee: null, note: '' }],
    };
    const saved = await saveAlert(body, { id: null, name: 'Demo' });
    if (!saved || 'error' in saved) throw new Error(`the demo alert ${name}: ${saved?.error}`);
    ids.push(saved.id);
    await db
      .update(alert)
      .set({ createdAt: since, triggerEditedAt: since })
      .where(eq(alert.id, saved.id));
  }
  const stored = await db
    .select()
    .from(event)
    .where(inArray(event.vehicleId, vehicleIds))
    .orderBy(asc(event.occurredAt));
  for (const row of stored) {
    if (!row.vehicleId) continue;
    const moment = {
      kind: 'event' as const,
      id: row.id,
      vehicleId: row.vehicleId,
      at: row.occurredAt.toISOString(),
      type: row.type,
      channel: row.channel,
      speedKmh: row.speedKmh,
      lat: row.lat,
      lon: row.lon,
    };
    /// Only the stand's own alerts answer its history: one a person made hears from when it was made.
    await fireMoments([moment], new Date(row.occurredAt.getTime() + SECOND_MS), stateAt, ids);
  }
  await runFirings();
}
