// The stand's alerts. An install starts with none, so the demo makes its own by name, through the
// same save a person's form uses, and has them answer the fortnight it has just filled.
import type { AlertAction, AlertBody, AlertTiming, Level } from '@fleetsight-core/contract';
import { asc, eq, inArray } from 'drizzle-orm';
import { SECOND_MS } from '../config/time.js';
import { db } from '../db/client.js';
import { alert, event } from '../db/schema.js';
import { fireMoments, listAlerts, runFirings, saveAlert } from '../domain/alerts/index.js';
import { stateAt } from '../domain/ingest/index.js';

const TASK: AlertAction = { kind: 'task', assignee: null, note: '' };
const OWNERS = { userIds: [], roles: ['owner' as const], groupPeople: false };
const ONCE_A_DAY: Partial<AlertTiming> = { capPerDay: 1 };

/// Every type the demo's cameras raise, under the level a fleet manager would likely give it. Only
/// what someone should look at becomes a card: harsh driving, more than half of all alarms, pops up
/// for the owner once a unit a day, and overspeed makes one card a unit a day.
const ALERTS: {
  name: string;
  level: Level;
  types: string[];
  actions: AlertAction[];
  timing?: Partial<AlertTiming>;
}[] = [
  {
    name: 'Harsh driving',
    level: 'low',
    types: ['harsh_brake', 'harsh_accel', 'harsh_corner'],
    actions: [{ kind: 'popup', to: OWNERS }],
    timing: ONCE_A_DAY,
  },
  {
    name: 'Overspeed alarms',
    level: 'medium',
    types: ['overspeed'],
    actions: [TASK],
    timing: ONCE_A_DAY,
  },
  {
    name: 'Distracted driver',
    level: 'high',
    types: ['distraction', 'phone_use', 'no_seatbelt'],
    actions: [TASK],
  },
  {
    name: 'Fatigue and collisions',
    level: 'critical',
    types: ['fatigue', 'forward_collision', 'lens_blocked'],
    actions: [TASK, { kind: 'popup', to: OWNERS }],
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
  for (const { name, level, types, actions, timing } of ALERTS) {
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
      actions,
      ...(timing ? { timing } : {}),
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
