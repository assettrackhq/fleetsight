// The card an alert's task action puts on the board, and the level it gives it.
import { type AlertAction, fillAlert } from '@routly/contract';
import { eq, sql } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { event, eventComment, user, vehicle } from '../../db/schema.js';
import { writeAudit } from '../../infra/audit.js';
import { newId } from '../../infra/id.js';
import { publish } from '../../infra/stream.js';
import type { Scene } from './deeds.js';
import { Hopeless, type Result } from './tries.js';
import { num, valuesOf } from './values.js';

/// The person a firing recorded, or null once they are removed: the action was recorded when it
/// fired, and an id that no longer resolves would refuse the card on every try.
const assigneeOf = (id: string) =>
  sql<string | null>`(select ${user.id} from ${user} where ${user.id} = ${id})`;

const graded = sql`${event.detail} @> '{"byAlert": true}'::jsonb`;

/**
 * The card: for an event trigger the event itself goes on the board, otherwise a card of type
 * `alert` keyed by the firing. A card an alert already graded keeps the higher of its level and this
 * one; any other takes this one, since a card a person made has no level. The assignee stays unless
 * this action names one. `detail.byAlert` marks a graded card, and reports read severity by it.
 */
export async function task(
  action: Extract<AlertAction, { kind: 'task' }>,
  scene: Scene,
  now: Date,
): Promise<Result> {
  const { firing, severity } = scene;
  const t = firing.trigger;
  const eventId = await db.transaction(async () => {
    let id: string | undefined;
    if (typeof t.eventId === 'string') {
      [{ id } = { id: undefined }] = await db
        .update(event)
        .set({
          onBoard: true,
          /// The letter cursor reads `ingestedAt`, so a record put on the board now lands now.
          ingestedAt: sql`case when ${event.onBoard} then ${event.ingestedAt} else ${now} end`,
          severity: sql`greatest(case when ${graded} then ${event.severity} else 0 end, ${severity})`,
          detail: sql`${event.detail} || '{"byAlert": true}'::jsonb`,
          ...(action.assignee ? { assigneeId: assigneeOf(action.assignee) } : {}),
        })
        .where(eq(event.id, t.eventId))
        .returning({ id: event.id });
      if (!id) throw new Hopeless('the event is no longer stored');
    } else {
      const unit = firing.vehicleId
        ? (
            await db
              .select({ ident: vehicle.ident })
              .from(vehicle)
              .where(eq(vehicle.id, firing.vehicleId))
          )[0]
        : undefined;
      await db
        .insert(event)
        .values({
          id: newId(),
          key: firing.key,
          ident: unit?.ident ?? '',
          vehicleId: firing.vehicleId,
          type: 'alert',
          severity,
          occurredAt: firing.at,
          receivedAt: firing.at,
          lat: num(t.lat),
          lon: num(t.lon),
          speedKmh: num(t.speed) ?? num(t.maxSpeed),
          source: 'alert',
          detail: {
            alertId: firing.alertId,
            alert: firing.alertName,
            edge: firing.edge,
            byAlert: true,
          },
          onBoard: true,
          ingestedAt: now,
          assigneeId: action.assignee ? assigneeOf(action.assignee) : null,
        })
        .onConflictDoNothing();
      [{ id } = { id: undefined }] = await db
        .select({ id: event.id })
        .from(event)
        .where(eq(event.key, firing.key));
    }
    if (!id) throw new Error('the card was not stored');
    const note = fillAlert(action.note, await valuesOf(firing, id)).trim();
    if (note)
      await db.insert(eventComment).values({
        id: newId(),
        eventId: id,
        authorId: '',
        authorName: firing.alertName,
        body: note,
      });
    await writeAudit({
      actorName: firing.alertName,
      actorKind: 'alert',
      action: 'card.write',
      target: id,
      detail: { firing: firing.id, assigneeId: action.assignee, severity },
    });
    return id;
  });
  publish({ kind: 'events' });
  return { eventId };
}
