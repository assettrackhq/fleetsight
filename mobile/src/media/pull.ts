// Asking a camera's SD card for a stretch of video. The card answers when the camera is next
// online unless it is asked for now; the request then shows its progress under Videos › Pulled.
import { useCallback } from 'react';
import { useSend } from '@/api/hooks';
import { feel } from '@/lib/feel';

export interface PullAsk {
  vehicleId: string;
  channels: number[];
  from: string;
  to: string;
  now?: boolean;
}

export function usePullClip() {
  const made = useSend('post', '/v1/sd/requests');
  const pull = useCallback(
    async ({ vehicleId, channels, from, to, now = false }: PullAsk) => {
      const request = await made.send({
        body: { vehicleId, channels, from, to, mode: now ? 'now' : 'when_online' },
      });
      if (request) feel.done();
      else feel.refused();
      return request;
    },
    [made.send],
  );
  return { pull, busy: made.busy, error: made.error };
}
