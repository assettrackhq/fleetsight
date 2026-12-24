// Chronology's map: the span's track with its tasks, and a player under it that moves the unit
// along the track at a chosen speed, inside the whole span or a scope picked off the bar.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { type EventRow, type TrackPoint, type Trip, useLoad, type Zones } from '@/api';
import { type Mark, TrackMap } from '@/components/domain/maps';
import { Pause, Play, Route, X } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/feedback';
import { Segmented } from '@/components/ui/tabs';
import { eventName } from '@/domain/meta';
import type { Period } from '@/domain/period';
import { atExact, speed, spotOf, stamp } from '@/format';
import { m } from '@/paraglide/messages.js';
import type { Opened } from '../open';
import { spotAt, timesOf } from './clock';
import { RATES, type Rate, usePlay } from './play';
import { clampTo, type Range, Scrubber } from './scrubber';

type Event = EventRow['event'];
const NO_POINTS: TrackPoint[] = [];

export function ChronologyMap({
  points,
  trips,
  tasks,
  period,
  scope,
  onScope,
  open,
  onOpen,
}: {
  points: TrackPoint[] | null;
  trips: Trip[];
  tasks: Event[];
  period: Period;
  scope: Range | null;
  onScope: (scope: Range | null) => void;
  open: string | null;
  onOpen: (item: Opened) => void;
}) {
  const times = useMemo(() => timesOf(points ?? []), [points]);
  const span = useMemo<Range>(
    () => ({
      from: times[0] ?? Date.parse(period.from),
      to: times.at(-1) ?? Date.parse(period.to),
    }),
    [times, period],
  );
  const bounds = scope ?? span;
  const [t, setT] = useState(bounds.from);
  const { playing, setPlaying, rate, setRate } = usePlay(times, t, setT, bounds.to);
  const [follow, setFollow] = useState(true);
  const unfollow = useCallback(() => setFollow(false), []);
  const zones = useLoad<Zones>('/zones').data?.zones;

  // A new scope or span starts its playback at its own beginning.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a new bounds resets it
  useEffect(() => {
    setT(bounds.from);
    setPlaying(false);
  }, [bounds.from, bounds.to, scope]);

  const spot = points ? spotAt(points, times, t) : null;
  const focus = useMemo(
    () =>
      scope && points
        ? points.filter(
            (_, i) => (times[i] as number) >= scope.from && (times[i] as number) <= scope.to,
          )
        : [],
    [scope, points, times],
  );
  const marks = useMemo<Mark[]>(
    () =>
      tasks.flatMap((e) => {
        const spot = spotOf(e.position);
        return spot
          ? [
              {
                ...spot,
                tone: e.id === open ? 'danger' : 'warning',
                kind: 'event',
                title: m.common_tip_event_at({
                  event: eventName(e.type, e.detail),
                  time: stamp(e.occurredAt),
                }),
                onClick: () => onOpen({ kind: 'task', id: e.id }),
              } satisfies Mark,
            ]
          : [];
      }),
    [tasks, open, onOpen],
  );

  if (points && points.length === 0)
    return (
      <Card className="h-full">
        <EmptyState icon={<Route />} title={m.unit_empty_no_positions()} />
      </Card>
    );

  return (
    <Card className="flex h-full flex-col overflow-hidden">
      <div className="relative min-h-0 flex-1">
        <TrackMap
          points={points ?? NO_POINTS}
          focus={focus}
          marks={marks}
          cursor={spot}
          follow={follow && playing}
          onPan={unfollow}
          zones={zones}
        />
        {spot ? (
          <span className="tabular-nums absolute top-2 left-2 rounded-md border border-border bg-card/95 px-2 py-1 text-label shadow-card">
            {atExact(new Date(t).toISOString())} · {speed(Math.round(spot.speedKmh))}
          </span>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center gap-2 border-t border-border p-2">
        <Button
          variant="ghost"
          size="icon"
          aria-label={playing ? m.common_button_pause() : m.common_button_play()}
          title={playing ? m.common_button_pause() : m.common_button_play()}
          disabled={!points?.length}
          onClick={() => {
            if (!playing && t >= bounds.to) setT(bounds.from);
            setFollow(true);
            setPlaying(!playing);
          }}
        >
          {playing ? <Pause className="size-4" /> : <Play className="size-4" />}
        </Button>
        <Scrubber
          span={span}
          trips={trips.map((trip) => ({ from: Date.parse(trip.begin), to: Date.parse(trip.end) }))}
          ticks={tasks.map((e) => ({
            id: e.id,
            at: Date.parse(e.occurredAt),
            title: m.common_tip_event_at({
              event: eventName(e.type, e.detail),
              time: stamp(e.occurredAt),
            }),
          }))}
          t={t}
          scope={scope}
          onSeek={(next) => setT(clampTo(bounds, next))}
          onScope={onScope}
          onTick={(tick) => {
            setT(clampTo(bounds, tick.at));
            onOpen({ kind: 'task', id: tick.id });
          }}
        />
        {scope ? (
          <Button
            variant="ghost"
            size="icon"
            aria-label={m.unit_tip_clear_scope()}
            title={m.unit_tip_clear_scope()}
            onClick={() => onScope(null)}
          >
            <X className="size-4" />
          </Button>
        ) : null}
        <Segmented<Rate>
          value={rate}
          onChange={setRate}
          options={RATES.map((r) => ({ value: r, label: m.common_select_rate({ rate: r }) }))}
        />
      </div>
    </Card>
  );
}
