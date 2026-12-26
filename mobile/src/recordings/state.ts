import { ApiError, receive, refusal } from '@/api/client';
import type { SdClips } from '@/api/schema';
import { instantAt, timeSeconds } from '@/lib/readerTime';

export const JPEG_REFUSAL = 'The install returned something other than a JPEG. No still is shown.';

export interface Frame {
  readonly uri: string;
  readonly byteCount: number;
}

/** A non-JPEG success has no invented HTTP or gateway status. */
export class FrameFormatError extends Error {}

/** The byte read uses the same held session cookie and cancellation as every other API read. */
export const readFrame = (
  base: string,
  vehicleId: string,
  channel: number,
  at: string,
  signal: AbortSignal,
): Promise<Frame> =>
  receive(
    base,
    'get',
    '/v1/vehicles/{vehicleId}/frame',
    { params: { vehicleId }, query: { channel, at }, signal },
    async (answer) => {
      if (!answer.ok) throw new ApiError(answer.status, await refusal(answer));
      const bytes = new Uint8Array(await answer.arrayBuffer());
      const jpeg =
        (answer.headers.get('content-type')?.split(';', 1)[0] ?? '').toLowerCase() === 'image/jpeg';
      if (
        !jpeg ||
        bytes.length < 4 ||
        bytes[0] !== 0xff ||
        bytes[1] !== 0xd8 ||
        bytes.at(-2) !== 0xff ||
        bytes.at(-1) !== 0xd9
      ) {
        throw new FrameFormatError(JPEG_REFUSAL);
      }
      // Hermes accepts bounded argument chunks; the service's roughly 165 KB still needs no file.
      let binary = '';
      for (let at = 0; at < bytes.length; at += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
      }
      return {
        uri: `data:image/jpeg;base64,${globalThis.btoa(binary)}`,
        byteCount: bytes.length,
      };
    },
  );

/** Uses the established DST-aware hour resolver without adding another wall-clock conversion. */
export const secondAt = (day: string, clock: string, zone?: string): string | null => {
  const match = /^([01]\d|2[0-3]):([0-5]\d):([0-5]\d)$/.exec(clock);
  if (!match) return null;
  const at = new Date(instantAt(day, match[1] ?? '00', zone));
  at.setUTCMinutes(Number(match[2]), Number(match[3]), 0);
  return at.toISOString();
};

export const wallClock = timeSeconds;

export interface ReadFailure {
  readonly title: string;
  readonly reason: string;
}

/** Distinguish transport and gateway failures without replacing the install's actual reason. */
export function readFailure(cause: unknown, subject: 'unit' | 'card' | 'still'): ReadFailure {
  const reason = cause instanceof Error ? cause.message : String(cause);
  if (cause instanceof FrameFormatError) {
    return { title: 'The install returned an invalid still body.', reason };
  }
  if (!(cause instanceof ApiError)) {
    return { title: 'Cannot reach the install.', reason: `${reason} Reconnect and try again.` };
  }
  if (cause.cancelled) {
    return {
      title: 'The read was cancelled.',
      reason: 'Choose the read again when you are ready.',
    };
  }
  if (cause.status === 0) {
    return { title: 'Cannot reach the install.', reason: `${reason} Reconnect and try again.` };
  }
  if (cause.status === 502) {
    return { title: 'The gateway could not complete the read (502).', reason };
  }
  if (cause.status === 503) {
    return { title: 'The gateway or install is unavailable (503).', reason };
  }
  return { title: `The install refused the ${subject} read (${cause.status}).`, reason };
}

export interface ChannelClips {
  readonly channel: number;
  readonly clips: SdClips['clips'];
}

export const byChannel = (clips: SdClips['clips']): ChannelClips[] => {
  const channels = new Map<number, SdClips['clips']>();
  for (const clip of clips) {
    channels.set(clip.channel, [...(channels.get(clip.channel) ?? []), clip]);
  }
  return [...channels]
    .sort(([a], [b]) => a - b)
    .map(([channel, rows]) => ({
      channel,
      clips: rows.sort((a, b) => a.begin.localeCompare(b.begin)),
    }));
};

export const returnedBytes = (clips: SdClips['clips']): number =>
  clips.reduce((total, clip) => total + clip.sizeBytes, 0);
