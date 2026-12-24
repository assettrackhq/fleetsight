import { SECOND_MS } from '@routly/contract/plain';
import { type RefObject, useRef, useState } from 'react';
import {
  type EventDetails,
  type EventPage,
  type EventRow,
  type MediaRow,
  type Message,
  type Messages,
  type SensorSeries,
  type TrackPoint,
  useLoad,
} from '@/api';
import { PAGE_SIZE, POLL_MS } from '@/api/rhythm';
import { eventName } from '@/domain/meta';
import { MINUTE_MS } from '@/domain/time';
import { spotOf } from '@/format';
import type { PlayerControl } from './player';

/** Others' changes show up within this, without anyone reloading. */
export const EVENT_REFRESH_MS = POLL_MS.live;
/** An alarm with no clip to time it by: this much either side of the moment. */
const AROUND_MS = 30 * SECOND_MS;
/** The route reaches this far before and after, so where the unit came from shows too. */
export const CONTEXT_MS = MINUTE_MS;
/** How far either side of the event the sensor window may be zoomed out or panned. */
export const OUTER_MS = 10 * MINUTE_MS;

/** The event's end, when the raw detail holds a valid instant. */
export function endedAtOf(detail: unknown): string | undefined {
  if (typeof detail !== 'object' || detail === null) return undefined;
  const { endedAt } = detail as { endedAt?: unknown };
  if (typeof endedAt !== 'string' || !Number.isFinite(Date.parse(endedAt))) return undefined;
  return endedAt;
}

/** The stretch of time the event covers: the recording, the clips, or the moment and around it. */
export function eventWindow(data: EventDetails): { from: number; to: number } {
  const endedAt = endedAtOf(data.event.detail);
  const start = Date.parse(data.event.occurredAt);
  const clips = data.media.filter((m) => m.kind === 'clip');
  if (endedAt) return { from: start, to: Date.parse(endedAt) };
  if (clips.length > 0)
    return {
      from: Math.min(...clips.map((c) => Date.parse(c.startedAt))),
      to: Math.max(...clips.map((c) => Date.parse(c.startedAt) + c.durationMs)),
    };
  return { from: start - AROUND_MS, to: start + AROUND_MS };
}

/**
 * What the footage view plays and draws: the unit, its files, the stretch they cover and the spot
 * to mark. An event is one; a story of the media library, which may be no event, is another.
 */
export type FootageSource = {
  vehicleId: string | null;
  media: MediaRow[];
  window: { from: number; to: number };
  mark: { lat: number; lon: number; title: string } | null;
  /** Handed over instead of fetched, as on a shared link's page; null when none was shared. */
  series?: SensorSeries | null;
  /** Where each file is fetched from, when not from the library. */
  src?: (id: string) => string;
  /** What may be shown besides the video; both by default. */
  show?: { map: boolean; sensors: boolean };
  /** The event the footage is of, marked among the unit's others. */
  current?: string;
};

export function footageOf(data: EventDetails): FootageSource {
  const { event } = data;
  const spot = spotOf(event.position);
  return {
    vehicleId: event.vehicleId,
    current: event.id,
    media: data.media,
    window: eventWindow(data),
    mark: spot ? { ...spot, title: eventName(event.type, event.detail) } : null,
  };
}

/** The unit's messages over the footage's time and a minute either side, oldest first. */
export function useMessages(source: FootageSource): Message[] | null {
  const w = source.window;
  const from = new Date(w.from - CONTEXT_MS).toISOString();
  const to = new Date(w.to + CONTEXT_MS).toISOString();
  const { data: messages } = useLoad<Messages>(
    source.vehicleId
      ? `/vehicles/${source.vehicleId}/messages?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`
      : null,
  );
  return messages ? [...messages.messages].reverse() : null;
}

/** A position on the path: a message with a fix, or a point of the sensor series. */
export type Fix = TrackPoint;

/** Where the unit was at a moment, between the two fixes around it. */
export function positionAt(rows: Fix[], at: number): { lat: number; lon: number } | null {
  if (rows.length === 0) return null;
  const after = rows.findIndex((m) => Date.parse(m.at) >= at);
  if (after <= 0) {
    const m = rows[after === 0 ? 0 : rows.length - 1];
    return m ? { lat: m.position.latitude, lon: m.position.longitude } : null;
  }
  const a = rows[after - 1];
  const b = rows[after];
  if (!a || !b) return null;
  const k = (at - Date.parse(a.at)) / Math.max(1, Date.parse(b.at) - Date.parse(a.at));
  return {
    lat: a.position.latitude + (b.position.latitude - a.position.latitude) * k,
    lon: a.position.longitude + (b.position.longitude - a.position.longitude) * k,
  };
}

/** The unit's events over the stretch the window can be dragged to, this one included, oldest first. */
export function useNearby(source: FootageSource): EventRow[] {
  const base = source.window;
  const w = { from: base.from - OUTER_MS, to: base.to + OUTER_MS };
  const { data: page } = useLoad<EventPage>(
    source.vehicleId
      ? `/events?unit=${source.vehicleId}&from=${new Date(w.from).toISOString()}&to=${new Date(w.to).toISOString()}&pageSize=${PAGE_SIZE.list}`
      : null,
  );
  return [...(page?.events ?? [])].sort(
    (a, b) => Date.parse(a.event.occurredAt) - Date.parse(b.event.occurredAt),
  );
}

/** The play position the video, the map, the chart and its table share, and the way to move it. */
export type EventClock = {
  now: number | null;
  setNow: (at: number | null) => void;
  /** The moment under a pointer on the chart, its table or the map; it wins over `now` while set. */
  hover: number | null;
  setHover: (at: number | null) => void;
  player: RefObject<PlayerControl | null>;
  seek: (at: number) => void;
  /** A trip is playing or being scrubbed: `now` is where the unit was, and the map draws it so. */
  driving: boolean;
  setDriving: (on: boolean) => void;
};

export function useEventClock(): EventClock {
  const [now, setNow] = useState<number | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [driving, setDriving] = useState(false);
  const player = useRef<PlayerControl>(null);
  return {
    now,
    setNow,
    hover,
    setHover,
    player,
    driving,
    setDriving,
    seek: (at) => {
      setNow(at);
      player.current?.seek(at);
    },
  };
}
