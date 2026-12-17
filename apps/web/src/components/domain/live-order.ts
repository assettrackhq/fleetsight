// The order that makes a camera dial out, and which quality each picture was asked for in.
import { ApiError, api } from '@/api';

/** The terminal ignores the first order after a quiet spell; by the third it takes it. */
const START_TRIES = 3;
const START_AGAIN_MS = 2_500;

/** HD streams; a stream not listed is SD, the camera's light sub stream, which a view starts on. */
export const hd = new Set<string>();
export const id = (unitId: string, channel: number) => `${unitId}/${channel}`;
/** Whether this stream is asked for as SD: every order for it says so, keepalives included. */
export const isSd = (unitId: string, channel: number) => !hd.has(id(unitId, channel));

/**
 * Ask the camera to dial out. A terminal that did not answer (502) or has not dialled in yet (409)
 * is asked again at once: on a live camera the first order was refused and the fourth taken, and
 * waiting for the next keepalive instead leaves the tile reading Offline for a whole interval.
 */
export async function openStream(
  unitId: string,
  channel: number,
  body: { record?: boolean; from?: string } = {}, // `from`: the card from then, in the same playlist
): Promise<void> {
  for (let left = START_TRIES; ; left--) {
    try {
      await api.post(`/live/${unitId}`, { channel, sub: isSd(unitId, channel), ...body });
      return;
    } catch (why) {
      const status = why instanceof ApiError ? why.status : 0;
      if (left <= 1 || (status !== 502 && status !== 409)) throw why;
      await new Promise((done) => setTimeout(done, START_AGAIN_MS));
    }
  }
}
