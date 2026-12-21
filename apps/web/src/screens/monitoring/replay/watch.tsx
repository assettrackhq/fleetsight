// The focused unit's cameras played off their card from a moment, in Live's own unit view: the same
// camera chips, the same question before a recording starts, tiles with Live's SD and HD switch, and
// Live's recording, which keeps the stream the card is already pushing. A JT/T 1078 camera plays one
// card channel at a time and ignores an order for a second, so turning a camera on switches to it; a
// Streamax N9M recorder plays several card channels together, so its chips add and remove tiles.

import { type RefObject, useRef } from 'react';
import type { Unit } from '@/api';
import {
  addChannel,
  dropChannel,
  fromCard,
  record,
  useRecordings,
} from '@/components/domain/recording';
import { UnitLive } from '@/components/domain/video/live';
import { usableChannels } from '@/domain/channels';
import { SECOND_MS } from '@/domain/time';

export type Watch = { unitId: string; at: number; channels: number[] };

/** Further apart than this, a camera is put back in step with the first one. */
const STEP_MS = 1500;

/** A Streamax N9M recorder plays several card channels at once; a JT/T 1078 camera plays one and ignores a second order. */
export const playsCardChannelsTogether = (unit: Pick<Unit, 'protocol'>) => unit.protocol === 'n9m';

/** The cameras a card playback starts with: every usable one on an N9M, else the first. */
export const cardStartChannels = (unit: Unit): number[] => {
  const usable = usableChannels(unit).map((c) => c.n);
  return playsCardChannelsTogether(unit) ? usable : usable.slice(0, 1);
};

/** What a camera chip does: add or remove its tile on an N9M, else switch to it. */
export const toggleCardChannel = (unit: Unit, channels: number[], n: number): number[] => {
  const on = channels.includes(n);
  if (!playsCardChannelsTogether(unit)) return on ? [] : [n];
  return on ? channels.filter((x) => x !== n) : [...channels, n].sort((a, b) => a - b);
};

/**
 * The playback after a camera chip: on an N9M the whole set starts again together from the second
 * the lane is at, so a new lower camera cannot report an older time; a JT/T camera keeps its start.
 */
export const nextCardWatch = (
  unit: Unit,
  watch: Watch | null,
  at: number,
  channels: number[],
): Watch | null =>
  channels.length === 0
    ? null
    : {
        unitId: unit.id,
        at: playsCardChannelsTogether(unit) ? at : (watch?.at ?? at),
        channels,
      };

/** Whether two card playbacks are the same one: same unit, moment and cameras. */
export const sameCardWatch = (a: Watch | null, b: Watch | null): boolean =>
  a?.unitId === b?.unitId && a?.at === b?.at && a?.channels.join(',') === b?.channels.join(',');

/** The least loaded moment across the playing cameras, from where the card started. */
export const leastLoaded = (
  channels: number[],
  loaded: Record<number, number>,
  from: number,
): number => (channels.length === 0 ? from : Math.min(...channels.map((n) => loaded[n] ?? from)));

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
  /** The first camera's moment on screen and how far the least loaded camera has loaded, as times of day in ms. */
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
  // Each camera's loaded moment and the first camera's played moment, for this playback.
  const loaded = useRef<Record<number, number>>({});
  const played = useRef<number | null>(null);
  const scope = watch ? `${watch.unitId}|${watch.at}|${watch.channels.join(',')}` : '';
  const seen = useRef(scope);
  if (seen.current !== scope) {
    seen.current = scope;
    loaded.current = {};
    played.current = null;
  }

  // As Live's wall does: for someone who may record, a camera turned on is a camera recorded. On a
  // unit that plays cards together the other cameras stay on; on one that plays a channel at a
  // time the camera on before goes off and a recording running moves over with the picture.
  function onCamera(n: number) {
    const on = channels.includes(n);
    const next = toggleCardChannel(unit, channels, n);
    // Marked before the recording arms it, or arming would order the camera live over its card.
    if (!on) fromCard(unit.id, n, 'asked');
    onWatch(nextCardWatch(unit, watch, at, next));
    if (!mayRecord) return;
    // The new channel joins before the old leaves, so a recording moves over instead of stopping.
    if (!on) {
      if (rec) addChannel(unit, n);
      else record(unit, [n]);
    }
    for (const was of channels) if (!next.includes(was)) dropChannel(unit.id, was);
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
        onTime={(n, nowPlayed, nowLoaded) => {
          loaded.current[n] = nowLoaded;
          const least = leastLoaded(channels, loaded.current, watch?.at ?? 0);
          if (n === channels[0]) {
            played.current = nowPlayed;
            onTime(nowPlayed, least);
            seekCards(box.current, nowPlayed, STEP_MS);
          } else if (played.current !== null) {
            onTime(played.current, least);
          }
        }}
      />
    </div>
  );
}
