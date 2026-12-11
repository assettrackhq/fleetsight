// What a camera's answers do to its pull: a refusal ends it, and each batch of files is added
// to the row. The dispatcher in dispatch.ts is what hands a pull to the camera.
import { and, eq, inArray } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { media, sdRequest } from '../../db/schema.js';

/** The camera's word on a pull it took: 0 is done (the files say so), anything else ended it. */
export async function failedOnCamera(id: string, result: number): Promise<void> {
  if (result === 0) return;
  await db
    .update(sdRequest)
    .set({
      status: 'failed',
      error: result === 2 ? 'cancelled on the camera' : 'the camera could not send it',
    })
    .where(and(eq(sdRequest.id, id), eq(sdRequest.status, 'running')));
}

/**
 * The files of a transfer arrive in as many batches as the camera's connection takes, so this adds
 * to the row rather than replacing it. `progress` has nowhere to go but 0 and 1: nothing tells us
 * how many files to expect, so a fraction would be invented.
 */
export async function finishPull(id: string, mediaIds: string[], sizeBytes: number): Promise<void> {
  const row = (
    await db
      .select({
        status: sdRequest.status,
        mediaIds: sdRequest.mediaIds,
        sizeBytes: sdRequest.sizeBytes,
        eventId: sdRequest.eventId,
      })
      .from(sdRequest)
      .where(eq(sdRequest.id, id))
  )[0];
  /// Only a pull that is out with a camera, or one whose files are still coming in, takes more: a
  /// queued or failed row would be rewritten by an upload nobody is waiting for.
  if (!row || (row.status !== 'running' && row.status !== 'done')) return;

  const seen = new Set(row.mediaIds);
  await db
    .update(sdRequest)
    .set({
      status: 'done',
      progress: 1,
      mediaIds: [...row.mediaIds, ...mediaIds.filter((mediaId) => !seen.has(mediaId))],
      sizeBytes: row.sizeBytes + sizeBytes,
    })
    .where(eq(sdRequest.id, id));
  // A pull asked from a card files what it brought on that card, as its clips.
  if (row.eventId && mediaIds.length > 0)
    await db.update(media).set({ eventId: row.eventId }).where(inArray(media.id, mediaIds));
}

export async function failPull(id: string, why: string): Promise<void> {
  await db
    .update(sdRequest)
    .set({ status: 'failed', error: why })
    .where(and(eq(sdRequest.id, id), eq(sdRequest.status, 'running')));
}
