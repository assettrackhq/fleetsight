// One unit on the playback's clock: its name, then its trips, events, the stills and clips kept of
// it, and in grey what footage there is to watch, on its card or kept. It loads what the map draws.

import { useEffect, useMemo, useRef } from 'react';
import {
  allMedia,
  type EventPage,
  type MediaPage,
  type SdClips,
  type Track,
  type Trips,
  type Unit,
  useLoad,
} from '@/api';
import { PAGE_SIZE } from '@/api/rhythm';
import { filesOf } from '@/components/domain/story-media';
import { longestPull } from '@/components/domain/video/footage/shared.js';
import { RangeFrame, useRangeDrag } from '@/components/domain/video/selection';
import { hasCamera } from '@/domain/camera';
import { channelName } from '@/domain/channels';
import { eventName } from '@/domain/meta';
import type { Period } from '@/domain/period';
import { stamp } from '@/format';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { timesOf } from '../../unit/chronology/player/clock';
import { type Range, Scrubber } from '../../unit/chronology/player/scrubber';
import { keptPath } from './gallery';
import { union } from './math';

/** Under this many pixels a press is a click, as the bar itself counts it. */
const DRAG_PX = 6;

export type Loaded = {
  track: Track['points'];
  times: number[];
  events: EventPage['events'][number]['event'][];
  trips: Range[];
  /** The card's answer said the camera is offline. */
  offline: boolean;
};

export const LANE_GRID = 'grid grid-cols-[10rem_minmax(0,1fr)] items-center gap-x-3';

export function UnitLane({
  unit,
  period,
  color,
  focused,
  span,
  t,
  onSeek,
  onFocus,
  onLoaded,
  onCardSeek,
  onKept,
  picking,
  loaded: ahead,
}: {
  /** The card plays from this unit: a click on the bar moves its picture there. */
  onCardSeek?: (at: number) => void;
  /** A kept still or clip picked on the bar, by its story and its moment. */
  onKept: (id: string, at: number) => void;
  /** From where a card playback started to as far as it has loaded. */
  loaded?: Range | null;
  unit: Unit;
  period: Period;
  color: string;
  focused: boolean;
  span: Range;
  t: number;
  onSeek: (t: number) => void;
  onFocus: () => void;
  onLoaded: (id: string, loaded: Loaded) => void;
  /** A stretch being picked on this lane for footage: the bar takes drags instead of clicks. */
  picking?: { selection: Range; onSelection: (next: Range) => void } | null;
}) {
  const press = useRef<number | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  const range = useRangeDrag(
    bar,
    span,
    picking?.selection ?? span,
    picking?.onSelection ?? (() => {}),
    longestPull(),
  );
  const q = `from=${encodeURIComponent(period.from)}&to=${encodeURIComponent(period.to)}`;
  const { data: track } = useLoad<Track>(`/vehicles/${unit.id}/track?${q}`);
  const { data: trips } = useLoad<Trips>(`/vehicles/${unit.id}/trips?${q}`);
  const { data: page } = useLoad<EventPage>(
    `/events?unit=${unit.id}&${q}&pageSize=${PAGE_SIZE.strip}`,
  );
  const camera = hasCamera(unit);
  // A camera is asked for its card's list only while online: an offline one cannot answer.
  const { data: card } = useLoad<SdClips>(
    camera && unit.connected ? `/vehicles/${unit.id}/sd?${q}` : null,
  );
  const { data: kept } = useLoad<MediaPage>(
    camera ? keptPath(unit.id, period) : null,
    undefined,
    undefined,
    allMedia,
  );

  const loaded = useMemo<Loaded>(
    () => ({
      track: track?.points ?? [],
      times: timesOf(track?.points ?? []),
      events: (page?.events ?? []).map((row) => row.event),
      trips: (trips?.trips ?? []).map((trip) => ({
        from: Date.parse(trip.begin),
        to: Date.parse(trip.end),
      })),
      offline: card?.offline === true,
    }),
    [track, trips, page, card],
  );
  useEffect(() => onLoaded(unit.id, loaded), [unit.id, loaded, onLoaded]);

  const files = useMemo(
    () =>
      (kept?.media ?? [])
        .filter((item) => item.status !== 'gone')
        .flatMap((item) => filesOf(item).map((f) => ({ item: item.id, f }))),
    [kept],
  );
  const bands = useMemo(
    () =>
      union([
        ...(loaded.offline ? [] : (card?.clips ?? [])).map((c) => ({
          from: Date.parse(c.begin),
          to: Date.parse(c.end),
        })),
        ...files
          .filter(({ f }) => f.kind === 'clip')
          .map(({ f }) => ({
            from: Date.parse(f.startedAt),
            to: Date.parse(f.startedAt) + f.durationMs,
          })),
      ]),
    [loaded.offline, card, files],
  );
  // A story's cameras over the same stretch are one mark, its title naming them all.
  const stretches = new Map<string, typeof files>();
  for (const one of files) {
    const key = `${one.item}/${one.f.startedAt}/${one.f.durationMs}`;
    stretches.set(key, [...(stretches.get(key) ?? []), one]);
  }
  const marks = [...stretches.values()].flatMap((same) => {
    const { item, f } = same[0] ?? {};
    if (!item || !f) return [];
    const from = Date.parse(f.startedAt);
    if (from > span.to || from + f.durationMs < span.from) return [];
    return [
      {
        id: f.id,
        item,
        from,
        to: from + f.durationMs,
        title: m.monitoring_tip_kept({
          what: f.kind === 'photo' ? m.common_term_photo() : m.common_term_video(),
          camera: same
            .flatMap(({ f }) => (f.channel === null ? [] : [channelName(unit, f.channel)]))
            .join(', '),
          time: stamp(f.startedAt),
        }),
      },
    ];
  });

  return (
    // A press anywhere on the row focuses the unit and opens its pane; the bar under it seeks too.
    <div className={LANE_GRID} onPointerDownCapture={onFocus}>
      <button
        type="button"
        onClick={onFocus}
        aria-pressed={focused}
        className={cn(
          'flex h-control min-w-0 items-center gap-2 rounded-md px-2 text-left text-body hover:bg-muted',
          focused && 'bg-muted font-semibold',
        )}
      >
        <span className="size-2.5 shrink-0 rounded-full" style={{ background: color }} />
        <span className="truncate">{unit.name}</span>
      </button>
      {/* A click that did not drag moves the card's picture there too, while it plays. */}
      <div
        ref={bar}
        className="relative flex min-w-0"
        onPointerDown={(e) => {
          press.current = e.clientX;
        }}
        onPointerUp={(e) => {
          const x0 = press.current;
          press.current = null;
          const target = e.target as Element;
          const bar = target.closest('[role=slider]');
          if (x0 === null || Math.abs(e.clientX - x0) >= DRAG_PX || !bar) return;
          if (!onCardSeek || target.closest('[data-tick]')) return;
          const box = bar.getBoundingClientRect();
          const f = Math.min(Math.max((e.clientX - box.left) / box.width, 0), 1);
          onCardSeek(span.from + f * (span.to - span.from));
        }}
      >
        <Scrubber
          span={span}
          trips={loaded.trips}
          bands={bands}
          loaded={ahead}
          tone={color}
          ticks={loaded.events.flatMap((e) => {
            const at = Date.parse(e.occurredAt);
            if (at < span.from || at > span.to) return [];
            return [
              {
                id: e.id,
                at,
                title: m.common_tip_event_at({
                  event: eventName(e.type),
                  time: stamp(e.occurredAt),
                }),
              },
            ];
          })}
          t={t}
          scope={null}
          onSeek={onSeek}
          onTick={(tick) => onSeek(tick.at)}
          marks={marks}
          onMark={(mark) => {
            const item = marks.find((one) => one.id === mark.id)?.item;
            if (item) onKept(item, mark.from);
          }}
        />
        {picking ? (
          <div
            className="absolute inset-0 z-10 cursor-crosshair touch-none select-none"
            onPointerDown={range.down('new')}
            onPointerMove={range.move}
            onPointerUp={range.up}
            onPointerCancel={range.cancel}
            onLostPointerCapture={range.cancel}
          >
            {/* The frame reaches past the bar; inset, it stays clear of the sticky clock above. */}
            <div className="absolute inset-x-0 inset-y-1">
              <RangeFrame view={span} selection={picking.selection} down={range.down} />
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
