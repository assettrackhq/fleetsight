// Which cards are worth a letter, and who gets it. The job next door only writes the letter.
import {
  type Measurement,
  measurementOf,
  type Notifying,
  notifyingOf,
  type Post,
} from '@routly/contract';
import { and, asc, eq, gt, inArray, isNotNull, sql } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { SECOND_MS } from '../../config/time.js';
import { db } from '../../db/client.js';
import { event, user, vehicle } from '../../db/schema.js';
import { groupsOf } from '../fleet/index.js';

export interface Alert {
  id: string;
  type: string;
  severity: number;
  occurredAt: Date;
  ingestedAt: Date;
  speedKmh: number | null;
  /// The unit's own name, or the camera's terminal id when no unit is fitted to it yet.
  unit: string;
  unitId: string | null;
  groups: string[];
}

/**
 * Cards that landed after `since`, oldest first. An alarm that was already old when it landed is
 * never picked up — a camera uploading a week of its card is not a week of news — and `since` is
 * never further back than `held`, so a person who switches mail on is not sent last month. With
 * `overlap` the read starts that much before `since`, for a caller that tells repeats apart itself.
 */
export async function alertsSince(
  since: Date | null,
  now = new Date(),
  overlap = 0,
): Promise<Alert[]> {
  const floor = now.getTime() - limits.alerts.held;
  const start = since === null ? now.getTime() - limits.alerts.fresh : since.getTime() - overlap;
  const from = new Date(Math.max(start, floor));
  const rows = await db
    .select({
      id: event.id,
      type: event.type,
      severity: event.severity,
      occurredAt: event.occurredAt,
      ingestedAt: event.ingestedAt,
      speedKmh: event.speedKmh,
      unit: vehicle.name,
      unitId: event.vehicleId,
      ident: event.ident,
    })
    .from(event)
    .leftJoin(vehicle, eq(event.vehicleId, vehicle.id))
    .where(
      and(
        eq(event.onBoard, true),
        isNotNull(event.ingestedAt),
        gt(event.ingestedAt, from),
        sql`${event.occurredAt} >= ${event.ingestedAt} - make_interval(secs => ${limits.alerts.fresh / SECOND_MS})`,
      ),
    )
    .orderBy(asc(event.ingestedAt));
  const groups = await groupsOf([
    ...new Set(rows.flatMap((row) => (row.unitId ? [row.unitId] : []))),
  ]);
  return rows.map(({ ident, ...row }) => ({
    ...row,
    ingestedAt: row.ingestedAt ?? from,
    unit: row.unit || ident,
    groups: (row.unitId && groups.get(row.unitId)) || [],
  }));
}

export interface Reader {
  id: string;
  email: string;
  wants: Notifying;
  /// The units this reader's letters are written in.
  measurement: Measurement;
  /// The newest card this person has been written to about, or has been shown and not wanted.
  upTo: Date | null;
  /// The newest critical card that broke through their quiet hours, so the morning letter does
  /// not tell them again.
  criticalUpTo: Date | null;
}

/// Everybody who works the fleet and asked for this kind of letter. A viewer only looks, so a
/// letter in the night is not theirs. A person who never opened the screen counts as the plain
/// set, which is the behaviour the install had before the screen existed.
export async function alertRecipients(posts: Post[]): Promise<Reader[]> {
  return (
    await db
      .select({
        id: user.id,
        email: user.email,
        notifying: user.notifying,
        measurement: user.measurement,
        upTo: user.alertedUpTo,
        criticalUpTo: user.criticalUpTo,
      })
      .from(user)
      .where(inArray(user.role, ['owner', 'operator']))
  )
    .map(({ notifying, measurement, ...row }) => ({
      ...row,
      wants: notifyingOf(notifying),
      measurement: measurementOf(measurement),
    }))
    .filter((reader) => posts.includes(reader.wants.mail));
}

/// Moved only once the relay has taken the letter: what was not taken is written again next pass.
export async function markRead(userId: string, upTo: Date): Promise<void> {
  await db.update(user).set({ alertedUpTo: upTo }).where(eq(user.id, userId));
}

export async function markCriticalRead(userId: string, upTo: Date): Promise<void> {
  await db.update(user).set({ criticalUpTo: upTo }).where(eq(user.id, userId));
}
