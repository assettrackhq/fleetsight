// How many calls one caller may make in a window, counted in the installed state. The reference
// proxy has no rate limiter of its own, and the gateway's path does not pass through a proxy at
// all, so the ceiling lives here where every caller arrives.
import { limits } from '../config/limits.js';
import { SECOND_MS } from '../config/time.js';
import { state } from '../ports/index.js';

export type Bucket = 'api' | 'ingest' | 'live';

const ALLOWANCE: Record<Bucket, () => number> = {
  api: () => limits.edge.calls,
  ingest: () => limits.edge.ingestCalls,
  live: () => limits.edge.liveCalls,
};

/// The playlists and segments a player fetches on its own clock count apart from the API, so a
/// video wall neither runs out nor spends the allowance of the screen around it.
const SEGMENT = /^\/v1\/live\/[^/]+\/[^/]+\/[^/]+\.(m3u8|ts|mp4|m4s)$/;

export function bucketOf(path: string): Bucket {
  if (path.startsWith('/v1/ingest')) return 'ingest';
  return SEGMENT.test(path) ? 'live' : 'api';
}

/**
 * Seconds this caller must wait, or zero to go ahead. A window is fixed rather than rolling: the
 * burst at its edge is worth less than a list of timestamps per caller.
 */
export async function waitSeconds(who: string, bucket: Bucket, now = Date.now()): Promise<number> {
  const run = await state().count(`rate:${bucket}:${who}`, limits.edge.window);
  if (run.count <= ALLOWANCE[bucket]()) return 0;
  return Math.max(1, Math.ceil((run.until - now) / SECOND_MS));
}
