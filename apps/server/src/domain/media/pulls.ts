// What a camera's answers do to its pull: a refusal ends it, and each batch of files is added
// to the row. The dispatcher in dispatch.ts is what hands a pull to the camera.
import { and, eq, inArray, sql } from 'drizzle-orm';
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
 * to the row rather than replacing it, in one statement: two batches landing together must not
 * overwrite each other's ids or sizes. `progress` has nowhere to go but 0 and 1: nothing tells us
 * how many files to expect, so a fraction would be invented.
 *
 * The request id in a signed batch is the camera's own answer to that pull, so a row the
 * timeout sweep already failed or put back in the queue takes late files too: the transfer
 * happened, and a pull left failed with 0 bytes would send somebody to ask for it again.
 */
export async function finishPull(id: string, mediaIds: string[], sizeBytes: number): Promise<void> {
  const fresh = JSON.stringify([...new Set(mediaIds)]);
  const row = (
    await db
      .update(sdRequest)
      .set({
        status: 'done',
        progress: 1,
        error: null,
        mediaIds: sql`${sdRequest.mediaIds} || coalesce((select jsonb_agg(v) from jsonb_array_elements(${fresh}::jsonb) as v where not (${sdRequest.mediaIds} @> jsonb_build_array(v))), '[]'::jsonb)`,
        /// A batch delivered twice brings no new id and must not count its bytes twice.
        sizeBytes: sql`${sdRequest.sizeBytes} + case when exists (select 1 from jsonb_array_elements(${fresh}::jsonb) as v where not (${sdRequest.mediaIds} @> jsonb_build_array(v))) then ${sizeBytes} else 0 end`,
      })
      .where(eq(sdRequest.id, id))
      .returning({ eventId: sdRequest.eventId })
  )[0];
  if (!row) return;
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
