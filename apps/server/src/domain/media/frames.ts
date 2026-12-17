// A still off a camera's card at one second. The gateway plays the second back and keeps its key
// frame, about 165 KB over the camera's SIM; each picture is kept here, so a second already seen
// is never asked of the camera again. Each picture is also a photo in the unit's media at its
// moment, so the library shows it and retention takes it as it takes any other file.

import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { DAY_MS, SECOND_MS } from '../../config/time.js';
import { db } from '../../db/client.js';
import { media } from '../../db/schema.js';
import { newId } from '../../infra/id.js';
import { media as storage } from '../../ports/index.js';
import { onCamera } from '../core/index.js';
import { readSettings } from '../settings/index.js';
import { askCamera, type CameraRefusal, cameraOf, isRefusal } from './camera.js';

export async function frameAt(
  vehicleId: string,
  channel: number,
  at: Date,
  eventId: string | null = null,
): Promise<{ jpeg: Buffer; mediaId: string } | CameraRefusal> {
  const found = await cameraOf(vehicleId, channel);
  if (isRefusal(found)) return found;

  const second = Math.floor(at.getTime() / SECOND_MS);
  const storageKey = join('frames', vehicleId, String(channel), `${second}.jpg`);
  const kept = await storage().read(storageKey);
  if (kept) {
    const mediaId = await keep(
      vehicleId,
      found.ident,
      channel,
      second,
      storageKey,
      kept.length,
      eventId,
    );
    return { jpeg: kept, mediaId };
  }

  const answer = await askCamera(
    found.ident,
    '/frame',
    { channel, at: await onCamera(vehicleId, new Date(second * SECOND_MS)) },
    limits.gateway.frameDeadline,
  );
  if (isRefusal(answer)) {
    if (answer.reason === 'not_found') return { ...answer, error: 'the card holds nothing then' };
    if (answer.reason === 'busy') return { ...answer, error: 'a picture is already coming' };
    if (answer.reason === 'offline') return { ...answer, error: 'the camera is offline' };
    return answer;
  }
  const bytes = await answer.arrayBuffer().catch(() => null);
  if (!bytes) return { reason: 'unreachable', error: 'gateway unreachable' };
  const jpeg = Buffer.from(bytes);
  await storage().write(storageKey, jpeg);
  const mediaId = await keep(
    vehicleId,
    found.ident,
    channel,
    second,
    storageKey,
    jpeg.length,
    eventId,
  );
  return { jpeg, mediaId };
}

/**
 * The picture's row in the unit's media, and its id; a second taken again after retention swept it
 * comes back. A picture already filed on a card stays on that card.
 */
async function keep(
  vehicleId: string,
  ident: string,
  channel: number,
  second: number,
  storageKey: string,
  sizeBytes: number,
  eventId: string | null,
): Promise<string> {
  const startedAt = new Date(second * SECOND_MS);
  const expiresAt = new Date(startedAt.getTime() + (await readSettings()).retentionDays * DAY_MS);
  const id = newId();
  const [row] = await db
    .insert(media)
    .values({
      id,
      // Each still is a story of its own; the library lists one item per story.
      storyKey: id,
      key: `frame:${vehicleId}:${channel}:${second}`,
      ident,
      vehicleId,
      kind: 'photo',
      source: 'sd',
      channel,
      startedAt,
      sizeBytes,
      status: 'ready',
      storageKey,
      contentType: 'image/jpeg',
      fileName: `${second}.jpg`,
      expiresAt,
      eventId,
    })
    .onConflictDoUpdate({
      target: [media.orgId, media.key],
      set: {
        status: 'ready',
        sizeBytes,
        expiresAt,
        eventId: sql`coalesce(${media.eventId}, excluded.event_id)`,
      },
    })
    .returning({ id: media.id });
  return row?.id ?? id;
}
