// One trip read like a task: the facts as chips with what it was for under them, its playback and
// the footage over its window, then its notes. One column at every width.

import { useCallback, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { can } from '@/access';
import {
  api,
  type Me,
  type MediaPage,
  type SensorSeries,
  type TrackPoint,
  type Trip,
  type TripThread,
  type Unit,
  useSend,
} from '@/api';
import { PAGE_SIZE } from '@/api/rhythm';
import { WhenChips } from '@/components/domain/chips';
import {
  EVENT_REFRESH_MS,
  type EventClock,
  Footage,
  type FootageSource,
  TripPurpose,
  useMessages,
} from '@/components/domain/event';
import { type Mark, TrackMap } from '@/components/domain/maps';
import { PaneTitle } from '@/components/domain/PaneTitle';
import { filesOf } from '@/components/domain/story-media';
import { Thread } from '@/components/domain/Thread';
import {
  Gauge,
  Hourglass,
  Leaf,
  MapPin,
  Milestone,
  Route,
  Timer,
  UserRound,
} from '@/components/icons';
import { InfoChip } from '@/components/ui/chip';
import { Problem } from '@/components/ui/notice';
import { Panel } from '@/components/ui/panel';
import { dist, num, span, speed } from '@/format';
import { m } from '@/paraglide/messages.js';
import { useQuery } from '../unit/load.js';
import { useMoment } from './moment';
import { Playback } from './Playback';

const NO_MARKS: Mark[] = [];

export function TripPane({
  unit,
  me,
  trip,
  onSaved,
  onEvent,
  onClose,
  track,
  clock,
  onSeries,
  onMarks,
  mapBehind = false,
  className,
}: {
  unit: Unit;
  me: Me;
  trip: Trip;
  /** The trip's track as the map draws it, which the playback runs along. */
  track: TrackPoint[];
  /** The moment shared with the map behind the panes. */
  clock: EventClock;
  onSeries?: (series: SensorSeries | null) => void;
  onMarks?: (marks: Mark[]) => void;
  /** A map behind the card plays the trip; the card draws its own only at full screen. */
  mapBehind?: boolean;
  /** Its purpose or a note is stored: the trip is asked for again, so the timeline shows it too. */
  onSaved: () => void;
  /** Opens one of the trip's events in this pane's place. */
  onEvent: (id: string) => void;
  onClose: () => void;
  className?: string;
}) {
  const begin = encodeURIComponent(trip.begin);
  const { data, error, reload } = useQuery<TripThread>(
    `/vehicles/${unit.id}/trips/thread?begin=${begin}`,
    EVENT_REFRESH_MS,
  );
  // Camera chips only for what was recorded on the way.
  const { data: library, error: libraryError } = useQuery<MediaPage>(
    `/media?units=${unit.id}&from=${begin}&to=${encodeURIComponent(trip.end)}&pageSize=${PAGE_SIZE.period}`,
  );
  const source: FootageSource = {
    vehicleId: unit.id,
    media: (library?.media ?? []).flatMap(filesOf).filter((file) => file.status !== 'gone'),
    window: { from: Date.parse(trip.begin), to: Date.parse(trip.end) },
    mark: null,
    // The map beside the panes already draws this trip.
    show: { map: false, sensors: true },
  };
  const rows = useMessages(source);
  const mayWrite = can(me, 'card.write');
  const notes = data?.thread.filter((line) => line.kind === 'comment') ?? [];
  const { send, busy, error: unsent } = useSend();
  const saved = () => {
    onSaved();
    reload();
  };

  // With no map in sight the card draws one, from the first Play or full screen until it closes.
  const full = useSearchParams()[0].get('full') === 'card';
  const [played, setPlayed] = useState(false);
  const ownMap = (!mapBehind || full) && (played || full);
  const [series, setSeries] = useState<SensorSeries | null>(null);
  const [marks, setMarks] = useState<Mark[]>(NO_MARKS);
  const keepSeries = useCallback(
    (next: SensorSeries | null) => {
      setSeries(next);
      onSeries?.(next);
    },
    [onSeries],
  );
  const keepMarks = useCallback(
    (next: Mark[]) => {
      setMarks(next);
      onMarks?.(next);
    },
    [onMarks],
  );
  const moment = useMoment(track, clock, series);
  const shownMarks = useMemo(() => [...marks, ...moment.stops], [marks, moment.stops]);

  return (
    <Panel
      title={
        <PaneTitle
          icon={Route}
          name={<span className="truncate font-medium">{m.common_term_trip()}</span>}
          unit={{ name: unit.name, to: `/units/${unit.id}`, id: unit.id }}
        />
      }
      pane="card"
      onClose={onClose}
      foldable={false}
      className={className}
    >
      <div className="space-y-4 p-3">
        <Problem error={error ?? libraryError} />
        <div className="space-y-1">
          <Chips trip={trip} />
          <TripPurpose
            // An event card of this trip may change the purpose: the server's value starts over.
            key={data ? `purpose|${data.trip.purpose}` : 'purpose'}
            vehicleId={unit.id}
            trip={data?.trip ?? trip}
            mayWrite={mayWrite}
            onSaved={saved}
          />
        </div>
        {ownMap ? (
          <div className="h-52 overflow-hidden rounded-lg border border-border">
            <TrackMap
              points={track}
              marks={shownMarks}
              cursor={moment.cursor}
              follow={clock.driving}
            />
          </div>
        ) : null}
        <Playback
          unitId={unit.id}
          trip={trip}
          track={track}
          clock={clock}
          onEvent={onEvent}
          onMarks={keepMarks}
          onPlay={() => setPlayed(true)}
        />
        <Footage
          source={source}
          unit={unit}
          me={me}
          rows={rows}
          clock={clock}
          onSeries={keepSeries}
          // The sensors' own heading names the section, so it has no switch above it; with nothing
          // filmed the video part is only that switch's empty row.
          layout={({ video, sensors }) => (
            <div className="space-y-2">
              {source.media.length > 0 ? video : null}
              {sensors}
            </div>
          )}
        />
        {notes.length || mayWrite ? (
          <section className="space-y-2 px-3">
            <h3 className="text-body font-semibold">{m.common_term_notes()}</h3>
            <Problem error={unsent} />
            <Thread
              key={trip.id}
              comments={notes}
              you={me.name}
              mayWrite={mayWrite}
              busy={busy}
              onPost={async (body) => {
                const sent = await send(() =>
                  api.post(`/vehicles/${unit.id}/trips/comments`, { begin: trip.begin, body }),
                );
                if (sent === undefined) return false;
                saved();
                return true;
              }}
            />
          </section>
        ) : null}
      </div>
    </Panel>
  );
}

/** When, how far, how long, how fast, how long idle, the CO₂, and from where to where. */
function Chips({ trip }: { trip: Trip }) {
  const route = m.monitoring_tip_route({
    from: trip.startAddress ?? m.common_term_start(),
    to: trip.endAddress ?? m.common_term_end(),
  });
  return (
    <div className="flex flex-wrap items-center gap-1">
      <WhenChips from={trip.begin} to={trip.end} />
      <InfoChip title={m.common_term_distance()}>
        <Milestone /> {dist(trip.distanceKm)}
      </InfoChip>
      <InfoChip title={m.common_term_duration()}>
        <Timer /> {span(Date.parse(trip.end) - Date.parse(trip.begin))}
      </InfoChip>
      <InfoChip title={m.common_term_top_speed()}>
        <Gauge /> {m.monitoring_text_max_speed({ speed: speed(trip.maxSpeedKmh) })}
      </InfoChip>
      <InfoChip title={m.common_term_average_speed()}>
        <Gauge /> {m.monitoring_text_avg_speed({ speed: speed(trip.avgSpeedKmh) })}
      </InfoChip>
      <InfoChip title={m.monitoring_tip_idling()}>
        <Hourglass /> {span(trip.idleMs)}
      </InfoChip>
      {trip.driver ? (
        <InfoChip title={m.common_term_driver()}>
          <UserRound /> {trip.driver.name}
        </InfoChip>
      ) : null}
      <InfoChip title={m.monitoring_tip_co2()}>
        <Leaf /> {m.monitoring_text_co2_kg({ value: num(trip.co2Kg, 1) })}
      </InfoChip>
      <InfoChip title={route} className="max-w-full min-w-0">
        <MapPin /> <span className="truncate">{route}</span>
      </InfoChip>
    </div>
  );
}
