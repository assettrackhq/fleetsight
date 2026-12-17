// The focused unit's cameras played off their card from a moment, in Live's own unit view: the same
// camera chips, the same question before a recording starts, tiles with Live's SD and HD switch, and
// Live's recording, which keeps the stream the card is already pushing. A camera plays back one
// channel of its card at a time and ignores an order for a second, so turning a camera on here
// switches to it rather than adding a tile.

import type { RefObject } from 'react';
import type { Unit } from '@/api';
import {
  addChannel,
  dropChannel,
  fromCard,
  record,
  useRecordings,
} from '@/components/domain/recording';
import { UnitLive } from '@/components/domain/video/live';
import { SECOND_MS } from '@/domain/time';

export type Watch = { unitId: string; at: number; channels: number[] };

/** Further apart than this, a camera is put back in step with the first one. */
const STEP_MS = 1500;

/**
 * Moves every card's picture under `root` to the moment, each by the moment its own card starts at;
 * with `slack`, only a playing picture that has strayed further than that, so the cameras stay in
 * step without the first one being sought on every frame.
 */
export function seekCards(root: HTMLElement | null, at: number, slack = 0) {
  for (const el of root?.querySelectorAll<HTMLElement>('[data-from]') ?? []) {
    const video = el.querySelector('video');
    const from = Date.parse(el.dataset.from ?? '');
    if (!video || Number.isNaN(from) || (slack > 0 && video.paused)) continue;
    const want = Math.max(0, (at - from) / SECOND_MS);
    if (Math.abs(video.currentTime - want) * SECOND_MS > slack) video.currentTime = want;
  }
}

export function CardLive({
  unit,
  watch,
  at,
  onWatch,
  onTime,
  mayRecord,
  box,
}: {
  /** Where the tiles are, so the lane can seek them. */
  box: RefObject<HTMLDivElement | null>;
  /** The first camera's moment on screen and how far it has loaded, as times of day in ms. */
  onTime: (played: number, loaded: number) => void;
  unit: Unit;
  /** What plays now, if anything. */
  watch: Watch | null;
  /** The clock's second: where a first camera turned on starts. */
  at: number;
  onWatch: (next: Watch | null) => void;
  mayRecord: boolean;
}) {
  const recs = useRecordings();
  const rec = (mayRecord && recs.find((r) => r.unitId === unit.id && r.endedAt === null)) || null;
  const ended = recs.find((r) => r.unitId === unit.id && r.endedAt !== null) ?? null;
  const channels = watch?.channels ?? [];

  // As Live's wall does: for someone who may record, a camera turned on is a camera recorded. The
  // camera on before goes off, and a recording running moves over with the picture.
  function onCamera(n: number) {
    const on = channels.includes(n);
    // Marked before the recording arms it, or arming would order the camera live over its card.
    if (!on) fromCard(unit.id, n, 'asked');
    onWatch(on ? null : { unitId: unit.id, at: watch?.at ?? at, channels: [n] });
    if (!mayRecord) return;
    // The new channel joins before the old leaves, so a recording moves over instead of stopping.
    if (!on) {
      if (rec) addChannel(unit, n);
      else record(unit, [n]);
    }
    for (const was of channels) dropChannel(unit.id, was);
  }

  return (
    <div ref={box} className="overflow-hidden rounded-lg border border-border">
      <UnitLive
        // Another moment is another playback: every tile starts over from it.
        key={watch?.at ?? 0}
        unit={unit}
        channels={channels}
        rec={rec}
        ended={ended}
        mayRecord={mayRecord}
        from={watch ? new Date(watch.at).toISOString() : undefined}
        onCamera={onCamera}
        pair
        onTime={(n, played, loaded) => {
          if (n !== channels[0]) return;
          onTime(played, loaded);
          seekCards(box.current, played, STEP_MS);
        }}
      />
    </div>
  );
}
