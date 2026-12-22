// The clip and the still an alert pulls off the unit's card around its firing. Both go through the
// same footage path a person's request does, onto the card an earlier task of the firing made.
import { ALERT_CLIP_SIDE_MAX_S, type AlertAction } from '@routly/contract';
import { limits } from '../../config/limits.js';
import { SECOND_MS } from '../../config/time.js';
import { frameAt, requestFootage } from '../media/index.js';
import type { Scene } from './deeds.js';
import { each, Hopeless, type Result } from './tries.js';

/// A stored clip may predate the side limit; its wait and its pull clamp to it.
const side = (seconds: number) => Math.min(seconds, ALERT_CLIP_SIDE_MAX_S) * SECOND_MS;

/// When the camera has written the firing's moment, and its after-part, to its card: a pull or a
/// still asked before then finds nothing there. Null for an action that need not wait.
export function readyAt(action: AlertAction, at: Date): Date | null {
  const after = action.kind === 'video' ? side(action.afterS) : action.kind === 'image' ? 0 : null;
  return after === null ? null : new Date(at.getTime() + after + limits.firings.pullMargin);
}

async function unitOf({ firing }: Scene): Promise<string> {
  if (!firing.vehicleId) throw new Hopeless('the firing names no unit');
  return firing.vehicleId;
}

/// Done once the pull is queued: the pull's own status is what follows it from there, so a
/// when-online pull that waits a night spends none of the action's tries.
export async function video(
  action: Extract<AlertAction, { kind: 'video' }>,
  scene: Scene,
): Promise<Result> {
  const { firing, card } = scene;
  const at = firing.at.getTime();
  const made = await requestFootage(
    {
      vehicleId: await unitOf(scene),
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
): Promise<Result> {
  const { firing, card } = scene;
  const started = Array.isArray(result.done) && result.done.length > 0;
  const vehicleId = started && firing.vehicleId ? firing.vehicleId : await unitOf(scene);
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
