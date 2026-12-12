// Asking a camera's SD card for a stretch of video. The card answers when the camera is next
// online unless it is asked for now; the request then shows its progress under Videos › Pulled.
import { useCallback, useState } from 'react';
import { useSend } from '@/api/hooks';
import { feel } from '@/lib/feel';

/** What a screen says once an ask has gone through, after its own words about what was asked. */
export const PULL_LANDS = 'The clip lands under Videos › Pulled.';

export interface PullAsk {
  vehicleId: string;
  channels: number[];
  from: string;
  to: string;
  now?: boolean;
}

export function usePullClip() {
  const made = useSend('post', '/v1/sd/requests');
  // Whether the latest ask went through: a refusal after a success puts it back to false.
  const [asked, setAsked] = useState(false);
  const pull = useCallback(
    async ({ vehicleId, channels, from, to, now = false }: PullAsk) => {
      const request = await made.send({
        body: { vehicleId, channels, from, to, mode: now ? 'now' : 'when_online' },
      });
      if (request) feel.done();
      else feel.refused();
      setAsked(request !== null);
      return request;
    },
    [made.send],
  );
  return { pull, asked, busy: made.busy, error: made.error };
}
