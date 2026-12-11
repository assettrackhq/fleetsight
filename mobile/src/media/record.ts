// Keeping what a live channel shows. The stream is asked for with `record` first, the way the
// console does it, so the gateway holds the channel open for the recording and not only the view.
import { useCallback, useState } from 'react';
import { ApiError, refusal, send } from '@/api/client';
import { useSession } from '@/api/session';
import { feel } from '@/lib/feel';
import { openLive } from './live';

export function useRecord(vehicleId: string, channel: number) {
  const { base, lost } = useSession();
  const [since, setSince] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggle = useCallback(async () => {
    const stop = since !== null;
    setBusy(true);
    setError(null);
    try {
      if (!stop) await openLive(base, vehicleId, { channel, record: true });
      const answer = await send(base, 'post', '/v1/live/{vehicleId}/record', {
        params: { vehicleId },
        body: stop ? { channel, stop: true } : { channel },
      });
      if (!answer.ok) throw new ApiError(answer.status, await refusal(answer));
      setSince(stop ? null : Date.now());
      feel.done();
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 401) return lost();
      feel.refused();
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  }, [base, vehicleId, channel, since, lost]);

  return { since, busy, error, toggle };
}
