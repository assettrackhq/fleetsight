// The timers that keep a recording's stream and orders alive, apart from the recording's rows.
// A timer that has been released may not restart it when an earlier request finishes.

import { SECOND_MS } from '@routly/contract/plain';
import { api } from '@/api';
import { id, openStream } from './live-order';

/** The gateway drops an idle session ~45 s after the last order (a camera stopped publishing at
 * 45.8 s); two orders inside that window keep the pictures coming, one arrives too late. */
export const KEEPALIVE_MS = 25 * SECOND_MS;

const beats = new Map<string, number>();

export const isKeeping = (key: string) => beats.has(key);

/** A first successful order starts the recorder; later ones read its state, never restart it. */
export function keepRecording(
  unitId: string,
  channel: number,
  streaming: boolean,
  ended: () => void,
) {
  const key = id(unitId, channel);
  let ordered = false;
  const order = async () => {
    if (beats.get(key) !== beat) return;
    const answer = await api.post<{ recording?: boolean }>(`/live/${unitId}/record`, {
      channel,
      ...(ordered ? { stop: false } : {}),
    });
    if (beats.get(key) !== beat) return;
    if (ordered && answer.recording === false) ended();
    else ordered = true;
  };
  const beat = window.setInterval(
    () =>
      void openStream(unitId, channel)
        .then((sent) => {
          if (sent) return order();
        })
        .catch(() => {}),
    KEEPALIVE_MS,
  );
  beats.set(key, beat);
  // Not streaming yet: armed, the gateway starts the file on the camera's first frame.
  void openStream(unitId, channel, { record: !streaming })
    .then((sent) => {
      if (sent) return order();
    })
    .catch(() => {});
}

/** End the keepalive and the file. Live viewing has its own release at the call site. */
export function stopKeeping(key: string, unitId: string, channel: number) {
  window.clearInterval(beats.get(key));
  beats.delete(key);
  // Closing the file is what makes the gateway deliver it as the clip.
  void api.post(`/live/${unitId}/record`, { channel, stop: true }).catch(() => {});
}
