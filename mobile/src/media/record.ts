// Keeping what a live channel shows. The stream is asked for with `record` first, the way the
// console does it, so the gateway holds the channel open for the recording and not only the view.
import { useCallback, useEffect, useState } from 'react';
import { ApiError, refusal, send } from '@/api/client';
import { useSession } from '@/api/session';
import { feel } from '@/lib/feel';
import { openLive } from './live';

interface RecordState {
  key: string;
  since: number | null;
  busy: boolean;
  error: string | null;
}

export function useRecord(vehicleId: string, channel: number) {
  const { base, lost } = useSession();
  const key = `${vehicleId}:${channel}`;
  const [held, setHeld] = useState<RecordState>({ key, since: null, busy: false, error: null });
  const at = held.key === key ? held : { key, since: null, busy: false, error: null };
  const { since, busy, error } = at;

  // A channel switch leaves the old recording's stream behind: its state is not the new channel's.
  useEffect(() => {
    setHeld((prev) => (prev.key === key ? prev : { key, since: null, busy: false, error: null }));
  }, [key]);

  const settle = useCallback(
    (patch: Partial<Pick<RecordState, 'since' | 'busy' | 'error'>>) =>
      setHeld((prev) => (prev.key === key ? { ...prev, ...patch } : prev)),
    [key],
  );

  const toggle = useCallback(async () => {
    const stop = since !== null;
    setHeld((prev) => ({
      key,
      since: prev.key === key ? prev.since : null,
      busy: true,
      error: null,
    }));
    try {
      if (!stop) await openLive(base, vehicleId, { channel, record: true });
      const answer = await send(base, 'post', '/v1/live/{vehicleId}/record', {
        params: { vehicleId },
        body: stop ? { channel, stop: true } : { channel },
      });
      if (!answer.ok) throw new ApiError(answer.status, await refusal(answer));
      settle({ since: stop ? null : Date.now(), busy: false, error: null });
      feel.done();
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 401) {
        settle({ busy: false });
        return lost();
      }
      feel.refused();
      settle({
        busy: false,
        error: reason instanceof Error ? reason.message : String(reason),
      });
    }
  }, [key, base, vehicleId, channel, since, lost, settle]);

  return { since, busy, error, toggle };
}
