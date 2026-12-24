// A trip played back on the map: the unit's vehicle runs along its track on the clock the sensor
// chart, its table and the video share, at a multiple of real time, past the trip's events.

import { startTransition, useEffect, useMemo, useRef, useState } from 'react';
import { type EventPage, type TrackPoint, type Trip, useLoad } from '@/api';
import { PAGE_SIZE } from '@/api/rhythm';
import type { EventClock } from '@/components/domain/event';
import type { Mark } from '@/components/domain/maps';
import { Pause, Play } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Problem } from '@/components/ui/notice';
import { eventName, levelMeta } from '@/domain/meta';
import { clockExact, spotOf, clock as timeOf } from '@/format';
import { m } from '@/paraglide/messages.js';
import { spotAt, timesOf } from '../unit/chronology/player/clock';
import { RATES, usePlay } from '../unit/chronology/player/play';
import { Scrubber } from '../unit/chronology/player/scrubber';

const NO_MARKS: Mark[] = [];

export function Playback({
  unitId,
  trip,
  track,
  clock,
  onEvent,
  onMarks,
  onPlay,
}: {
  unitId: string;
  trip: Trip;
  /** The trip's track, the one the map draws. */
  track: TrackPoint[];
  clock: EventClock;
  /** Opens one of the trip's events, from its mark on the map. */
  onEvent: (id: string) => void;
  /** The trip's events as marks for the map behind the panes. */
  onMarks: (marks: Mark[]) => void;
  onPlay?: () => void;
}) {
  const span = useMemo(
    () => ({ from: Date.parse(trip.begin), to: Date.parse(trip.end) }),
    [trip.begin, trip.end],
  );
  const times = useMemo(() => timesOf(track), [track]);
  const t = Math.min(Math.max(clock.now ?? span.from, span.from), span.to);
  // A transition, like the router's own: a frame's moment set urgently interrupted a pane closing
  // or another trip opening on every frame, so neither showed until the playback ended.
  const { playing, setPlaying, rate, setRate } = usePlay(
    times,
    t,
    (at) => startTransition(() => clock.setNow(at)),
    span.to,
  );

  const { data, error } = useLoad<EventPage>(
    `/events?unit=${unitId}&from=${encodeURIComponent(trip.begin)}&to=${encodeURIComponent(trip.end)}&pageSize=${PAGE_SIZE.period}`,
  );
  const events = useMemo(
    () => (data?.events ?? []).map((row) => row.event).filter((e) => e.type !== 'live_recording'),
    [data],
  );
  const open = useRef(onEvent);
  open.current = onEvent;
  const marks = useMemo<Mark[]>(
    () =>
      events.flatMap((e) => {
        const at = Date.parse(e.occurredAt);
        // On the track where the unit was then, so the played dot runs over it; the event's own
        // fix only where the track does not reach.
        const covered = times.length > 0 && at >= (times[0] ?? 0) && at <= (times.at(-1) ?? 0);
        const spot = covered ? spotAt(track, times, at) : spotOf(e.position);
        if (!spot) return [];
        return [
          {
            lat: spot.lat,
            lon: spot.lon,
            tone: levelMeta(e.severity).tone,
            kind: 'event' as const,
            title: m.common_tip_event_at({
              event: eventName(e.type, e.detail),
              time: timeOf(e.occurredAt),
            }),
            onClick: () => open.current(e.id),
          },
        ];
      }),
    [events, track, times],
  );
  useEffect(() => {
    onMarks(marks);
    return () => onMarks(NO_MARKS);
  }, [marks, onMarks]);

  const profile = useMemo(
    () => track.map((p, i) => ({ at: times[i] ?? Date.parse(p.at), v: p.position.speed })),
    [track, times],
  );

  const [scrubbing, setScrubbing] = useState(false);
  const { setDriving } = clock;
  useEffect(() => {
    setDriving(playing || scrubbing);
    return () => setDriving(false);
  }, [playing, scrubbing, setDriving]);

  function toggle() {
    if (playing) {
      setPlaying(false);
      // Paused, the video catches up with the dot.
      clock.seek(t);
      return;
    }
    if (t >= span.to) clock.setNow(span.from);
    setPlaying(true);
    onPlay?.();
  }

  // One line, as a video's controls: play, the bar, the moment, and the speed as a button that
  // steps through the rates, the way the player steps through its own.
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-2">
        <Button
          variant="ghost"
          size="icon"
          aria-label={playing ? m.common_button_pause() : m.common_button_play()}
          title={playing ? m.common_button_pause() : m.common_button_play()}
          disabled={track.length < 2}
          onClick={toggle}
        >
          {playing ? (
            <Pause className="size-4 fill-current" />
          ) : (
            <Play className="size-4 translate-x-px fill-current" />
          )}
        </Button>
        {/* A drag along the bar is scrubbing; a click only moves the moment, as on the map. */}
        <div
          className="flex min-w-0 flex-1"
          onPointerMove={(e) => {
            if (e.buttons === 1 && !scrubbing) setScrubbing(true);
          }}
          onPointerUp={() => setScrubbing(false)}
          onPointerCancel={() => setScrubbing(false)}
        >
          <Scrubber
            span={span}
            trips={[span]}
            profile={profile}
            ticks={events.map((e) => ({
              id: e.id,
              at: Date.parse(e.occurredAt),
              title: m.common_tip_event_at({
                event: eventName(e.type, e.detail),
                time: timeOf(e.occurredAt),
              }),
            }))}
            t={t}
            scope={null}
            onSeek={clock.seek}
            onTick={(tick) => clock.seek(tick.at)}
          />
        </div>
        <span className="tabular-nums shrink-0 text-label text-muted-foreground">
          {clockExact(new Date(t).toISOString())}
        </span>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setRate(RATES[(RATES.indexOf(rate) + 1) % RATES.length] ?? '1')}
          title={m.common_term_speed()}
          aria-label={m.common_term_speed()}
          className="tabular-nums shrink-0"
        >
          {m.common_select_rate({ rate })}
        </Button>
      </div>
      <Problem error={error} />
    </div>
  );
}
