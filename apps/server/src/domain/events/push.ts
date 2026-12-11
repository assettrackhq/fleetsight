// The browsers each person asked to be woken in, and what one of them shows when it is.
import { type Alarm, hears, notifyingOf } from '@fleetsight-core/contract';
import { and, asc, eq, inArray, notInArray } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { db } from '../../db/client.js';
import { acrossOrgs, currentOrg } from '../../db/org.js';
import { pushSubscription, user } from '../../db/schema.js';
import { type Alert, alertsSince } from './alerts.js';

/// A browser re-subscribing after its service rotated the endpoint is a new row; the oldest of a
/// person's browsers goes once they hold more than the limit. Across organisations, because the
/// browser may have been subscribed by someone in another one, whose row this takes over.
export async function savePushEndpoint(userId: string, endpoint: string): Promise<void> {
  await acrossOrgs(() => savePush(userId, endpoint));
}

async function savePush(userId: string, endpoint: string): Promise<void> {
  await db.transaction(async (tx) => {
    await tx
      .insert(pushSubscription)
      .values({ endpoint, userId, createdAt: new Date() })
      .onConflictDoUpdate({
        target: pushSubscription.endpoint,
        set: { userId, orgId: currentOrg() },
      });
    const keep = (
      await tx
        .select({ endpoint: pushSubscription.endpoint })
        .from(pushSubscription)
        .where(eq(pushSubscription.userId, userId))
        .orderBy(asc(pushSubscription.createdAt))
    )
      .slice(-limits.push.mostPerPerson)
      .map((row) => row.endpoint);
    await tx
      .delete(pushSubscription)
      .where(and(eq(pushSubscription.userId, userId), notInArray(pushSubscription.endpoint, keep)));
  });
}

/// One person's own browser only: an endpoint is not a secret, so it is no licence to unsubscribe
/// somebody else.
export async function dropPushEndpoint(userId: string, endpoint: string): Promise<void> {
  await db
    .delete(pushSubscription)
    .where(and(eq(pushSubscription.userId, userId), eq(pushSubscription.endpoint, endpoint)));
}

export async function forgetPushEndpoints(endpoints: string[]): Promise<void> {
  if (endpoints.length === 0) return;
  await db.delete(pushSubscription).where(inArray(pushSubscription.endpoint, endpoints));
}

export interface PushReader {
  userId: string;
  endpoints: string[];
  wants: ReturnType<typeof notifyingOf>;
}

/// Everybody with a browser to wake who still wants one. A viewer is included: a notification in
/// their own browser is what they asked for, unlike a letter.
export async function pushReaders(): Promise<PushReader[]> {
  const rows = await db
    .select({
      userId: pushSubscription.userId,
      endpoint: pushSubscription.endpoint,
      notifying: user.notifying,
    })
    .from(pushSubscription)
    .innerJoin(user, eq(user.id, pushSubscription.userId));
  const readers = new Map<string, PushReader>();
  for (const row of rows) {
    const found = readers.get(row.userId) ?? {
      userId: row.userId,
      endpoints: [],
      wants: notifyingOf(row.notifying),
    };
    found.endpoints.push(row.endpoint);
    readers.set(row.userId, found);
  }
  return [...readers.values()].filter((reader) => reader.wants.desktop);
}

const asAlarm = (one: Alert): Alarm => ({
  kind: 'alarm',
  id: one.id,
  unit: one.unit,
  unitId: one.unitId,
  groups: one.groups,
  type: one.type,
  severity: one.severity,
  at: one.occurredAt.toISOString(),
});

/** The newest alarm this person wants that landed in the last few minutes, or null. */
export async function latestAlarmFor(userId: string, now = new Date()): Promise<Alarm | null> {
  const row = (
    await db.select({ notifying: user.notifying }).from(user).where(eq(user.id, userId))
  )[0];
  if (!row) return null;
  const wants = notifyingOf(row.notifying);
  const recent = await alertsSince(new Date(now.getTime() - limits.push.latest), now);
  const found = recent.reverse().find((one) => hears(wants, one, now));
  return found ? asAlarm(found) : null;
}
