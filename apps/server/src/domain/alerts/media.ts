// The clip and the still an alert pulls off the unit's card around its firing. Both go through the
// same footage path a person's request does, onto the card an earlier task of the firing made.
import { ALERT_CLIP_SIDE_MAX_S, type AlertAction } from '@routly/contract';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { SECOND_MS } from '../../config/time.js';
import { db } from '../../db/client.js';
import { alertAction, alertFiring } from '../../db/schema.js';
import { frameAt, requestFootage } from '../media/index.js';
import { installZone } from '../settings/index.js';
import type { Scene } from './deeds.js';
import { each, Hopeless, type Result, Skipped } from './tries.js';

/// A stored clip may predate the side limit; its wait and its pull clamp to it.
const side = (seconds: number) => Math.min(seconds, ALERT_CLIP_SIDE_MAX_S) * SECOND_MS;

/// When the camera has written the firing's moment, and its after-part, to its card: a pull or a
/// still asked before then finds nothing there. Null for an action that need not wait.
export function readyAt(action: AlertAction, at: Date): Date | null {
  const after = action.kind === 'video' ? side(action.afterS) : action.kind === 'image' ? 0 : null;
  return after === null ? null : new Date(at.getTime() + after + limits.firings.pullMargin);
}

/// The clips and stills this unit's alerts pulled on `now`'s day in the install's zone.
async function pullsToday(vehicleId: string, now: Date): Promise<number> {
  const zone = await installZone();
  const day = (stamp: unknown) => sql`(${stamp} at time zone ${zone})::date`;
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(alertAction)
    .innerJoin(alertFiring, eq(alertFiring.id, alertAction.firingId))
    .where(
      and(
        eq(alertFiring.vehicleId, vehicleId),
        inArray(alertAction.kind, ['video', 'image']),
        eq(alertAction.status, 'done'),
        sql`${day(alertAction.updatedAt)} = ${day(sql`${now.toISOString()}::timestamptz`)}`,
      ),
    );
  return row?.n ?? 0;
}

/// The unit to pull from, unless its alerts have had their pulls for the day.
async function unitOf({ firing }: Scene, now: Date): Promise<string> {
  if (!firing.vehicleId) throw new Hopeless('the firing names no unit');
  const most = limits.firings.pullsPerDay;
  if ((await pullsToday(firing.vehicleId, now)) >= most)
    throw new Skipped(`past ${most} pulls a day for this unit, set by FS_ALERT_PULLS_PER_DAY`);
  return firing.vehicleId;
}

/// Done once the pull is queued: the pull's own status is what follows it from there, so a
/// when-online pull that waits a night spends none of the action's tries.
export async function video(
  action: Extract<AlertAction, { kind: 'video' }>,
  scene: Scene,
  now: Date,
): Promise<Result> {
  const { firing, card } = scene;
  const at = firing.at.getTime();
  const made = await requestFootage(
    {
      vehicleId: await unitOf(scene, now),
      channels: action.channels,
      from: new Date(at - side(action.beforeS)).toISOString(),
      to: new Date(at + side(action.afterS)).toISOString(),
      quality: action.quality,
      /// A late clip asks for the camera when it is next online: `now` gives up after minutes.
      mode: firing.status === 'late' ? 'when_online' : action.mode,
    },
    { id: null, name: firing.alertName },
    card,
  );
  if (!made) throw new Hopeless('the unit has no camera');
  if (!('id' in made)) throw new Hopeless(made.error);
  return { requestId: made.id, ...(made.eventId ? { eventId: made.eventId } : {}) };
}

/// A camera that is away or busy now may answer on a later try; the rest never will.
const PASSING = new Set(['unreachable', 'busy', 'offline', 'no_gateway']);

export async function image(
  action: Extract<AlertAction, { kind: 'image' }>,
  scene: Scene,
  result: Result,
  now: Date,
): Promise<Result> {
  const { firing, card } = scene;
  const started = Array.isArray(result.done) && result.done.length > 0;
  /// Stills already begun finish: the day's limit is asked once, before the first channel.
  const vehicleId = started && firing.vehicleId ? firing.vehicleId : await unitOf(scene, now);
  /// `each` spreads this result after its loop, so the ids pushed here land beside `done`.
  const mediaIds = Array.isArray(result.mediaIds) ? [...(result.mediaIds as string[])] : [];
  return await each(
    action.channels.map(String),
    { ...result, mediaIds },
    async (channel) => {
      const got = await frameAt(vehicleId, Number(channel), firing.at, card);
      if ('mediaId' in got) {
        mediaIds.push(got.mediaId);
        return true;
      }
      if (PASSING.has(got.reason)) return false;
      throw new Hopeless(got.error);
    },
    'the camera did not hand over every still',
  );
}
