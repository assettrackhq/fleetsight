import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import type { EventDetails, Me, Message, SensorSeries, Unit } from '@/api';
import { useFollow } from '@/charts/zoom';
import type { Frame } from '@/components/domain/chrome';
import { TrackMap } from '@/components/domain/maps';
import { type Mark, MIN_WINDOW_MS, SensorPanel, usePicked } from '@/components/domain/timeline';
import { seriesOf } from '@/domain/camera';
import { channelName } from '@/domain/channels';
import { eventName, levelMeta } from '@/domain/meta';
import { cn } from '@/lib/cn';
import { onOff, usePersisted } from '@/lib/persist';
import { m } from '@/paraglide/messages.js';
import { clipSpan, trackOf, useSeries } from './series';
import { FootageVideo } from './video';
import {
  type EventClock,
  type Fix,
  type FootageSource,
  footageOf,
  positionAt,
  useNearby,
} from './window';

const CHARTS_KEY = 'fs.footage.sensors';

/** The footage's parts, for a caller that lays them out itself. */
type FootageParts = { video: ReactNode; sensors: ReactNode };

export function EventFootage({
  data,
  show,
  ...rest
}: { data: EventDetails; show?: FootageSource['show'] } & Omit<Props, 'source'>) {
  const source = footageOf(data);
  return <Footage source={show ? { ...source, show } : source} {...rest} />;
}

type Props = {
  source: FootageSource;
  unit: Unit | null;
  /** Absent on a page somebody opened from a link: nothing is downloaded from there. */
  me?: Me;
  /** The unit's messages, the path drawn until the sensor series is in. */
  rows: Message[] | null;
  clock: EventClock;
  /** The map's toggle held by the caller, so a chip outside the footage can open it. */
  map?: { on: boolean; set: (on: boolean) => void };
  onFrame?: (frame: Frame | null) => void;
  /**
   * Lays the parts out in place of the video above the sensors. The caller then decides whether
   * the sensors show, so they have no switch of their own here.
   */
  layout?: (parts: FootageParts) => ReactNode;
  /** The readings, for a map beside the footage that labels its cursor with them. */
  onSeries?: (series: SensorSeries | null) => void;
};

// Not the whole window: a live event's grows as clips arrive, and a remount would lose the position.
const sourceKey = (source: FootageSource) =>
  source.current ?? `${source.vehicleId}:${source.window.from}`;

/**
 * A chip per camera, the map and the sensors: what is on is shown, all on one clock. The play
 * position runs through the video, the map dot and every chart; a click on any of them moves it.
 */
export function Footage(props: Props) {
  return <FootageBody key={sourceKey(props.source)} {...props} />;
}

function FootageBody({
  source,
  unit,
  me,
  rows,
  clock,
  map: held,
  onFrame,
  layout,
  onSeries,
}: Props) {
  const { now, seek } = clock;
  const nearby = useNearby(source);
  const ticks = nearby
    .filter((r) => r.event.type !== 'live_recording')
    .map((r) => ({ at: Date.parse(r.event.occurredAt), label: eventName(r.event.type) }));
  const marks: Mark[] = nearby.map((r) => ({
    at: Date.parse(r.event.occurredAt),
    label: eventName(r.event.type),
    tone: levelMeta(r.event.severity).tone,
    current: r.event.id === source.current,
  }));
  const clips = source.media.filter((media) => media.kind === 'clip' && media.status === 'ready');
  const waiting = source.media.filter(
    (media) => media.kind === 'clip' && media.status === 'pending',
  );
  const photos = source.media.filter((media) => media.kind === 'photo' && media.status === 'ready');
  const [zoomed, setZoomed] = useState<string | null>(null);
  const [off, setOff] = useState<string[]>([]);
  const show = source.show ?? { map: true, sensors: true };
  const [ownMap, setOwnMap] = useState(show.map && clips.length === 0);
  const map = held ? held.on : ownMap;
  const setMap = held ? held.set : setOwnMap;
  // The first Play opens the map, so the unit is seen moving; turned off after that, it stays off.
  const played = useRef(false);
  const onPlay = () => {
    if (played.current || !show.map) return;
    played.current = true;
    setMap(true);
  };
  // What is on besides the cameras is remembered, so every event and story opens the same way.
  const [charts, setCharts] = usePersisted(CHARTS_KEY, '1', onOff);
  const [picked, pick] = usePicked();
  const { series: read, outer, home, span, setSpan } = useSeries(source);
  const series = useMemo(() => seriesOf(unit ?? undefined, read), [unit, read]);
  useFollow(now, span, outer, setSpan);
  useReportSeries(series, onSeries);
  const name = (n: number | null) => (n ? channelName(unit, n) : m.common_term_camera());
  const clip = clipSpan(clips);
  const track = trackOf(series, rows, span);

  const mapTile = (
    <EventMap
      mark={source.mark}
      points={track}
      cursor={now === null ? null : positionAt(track, now)}
      className="size-full"
    />
  );
  const video = (
    <FootageVideo
      source={source}
      me={me}
      clips={clips}
      waiting={waiting}
      photos={photos}
      name={name}
      state={{ off, setOff, zoomed, setZoomed }}
      map={{ on: map, set: setMap }}
      sensors={layout ? undefined : { on: charts, set: setCharts }}
      mapTile={mapTile}
      ticks={ticks}
      clock={clock}
      onFrame={onFrame}
      onPlay={onPlay}
    />
  );
  const sensors =
    series && show.sensors ? (
      <SensorPanel
        series={series}
        picked={picked}
        onPicked={pick}
        window={span}
        clip={clip}
        // Nothing played yet, the readings are the event's moment, or a trip's start where the
        // playback stands, not the last reading of the window.
        now={now ?? marks.find((k) => k.current)?.at ?? source.window.from}
        hover={clock.hover}
        onHover={clock.setHover}
        ticks={marks}
        onSeek={seek}
        nav={{ whole: outer, onView: (next) => setSpan(next ?? home), min: MIN_WINDOW_MS }}
      />
    ) : null;
  if (layout) return <>{layout({ video, sensors })}</>;
  return (
    <div className="space-y-2">
      {video}
      {charts ? sensors : null}
    </div>
  );
}

/** Hands the readings to the caller while they are in, and takes them back when they go. */
function useReportSeries(
  series: SensorSeries | null,
  onSeries?: (series: SensorSeries | null) => void,
) {
  useEffect(() => {
    if (!onSeries || !series) return;
    onSeries(series);
    return () => onSeries(null);
  }, [series, onSeries]);
}

/** The route over the stretch, the event marked on it and the unit moving with the video. */
function EventMap({
  mark,
  points,
  cursor,
  className,
}: {
  mark: FootageSource['mark'];
  points: Fix[];
  cursor: { lat: number; lon: number } | null;
  className?: string;
}) {
  const marks = mark ? [{ ...mark, tone: 'danger' as const }] : [];
  return (
    <div className={cn('overflow-hidden rounded-lg bg-muted/40', className)}>
      {points.length > 0 || marks.length > 0 ? (
        <TrackMap points={points} marks={marks} cursor={cursor} className="size-full" />
      ) : null}
    </div>
  );
}
