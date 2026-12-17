import type { ReactNode } from 'react';
import { can } from '@/access';
import type { Me } from '@/api';
import type { Frame } from '@/components/domain/chrome';
import { ChartLine, MapIcon, Video } from '@/components/icons';
import { Lightbox } from '@/components/ui/lightbox';
import { clock as timeOf } from '@/format';
import { m } from '@/paraglide/messages.js';
import { Bar, Chip } from './controls';
import { EventPlayer, type Tick } from './player';
import { laneOf } from './series';
import type { EventClock, FootageSource } from './window';

type Media = FootageSource['media'][number];

/** A switch with the state held by the caller. */
type Toggle = { on: boolean; set: (on: boolean) => void };

/** What the video part holds that must survive the caller laying it out elsewhere. */
type VideoState = {
  off: string[];
  setOff: (off: string[]) => void;
  zoomed: string | null;
  setZoomed: (id: string | null) => void;
};

function LaneChips({
  lanes,
  state,
  name,
}: {
  lanes: Media[];
  state: VideoState;
  name: (channel: number | null) => string;
}) {
  const { off, setOff } = state;
  return (
    <Bar>
      {lanes.map((c) => {
        const lane = laneOf(c);
        const on = !off.includes(lane);
        return (
          <Chip
            key={lane}
            on={on}
            onClick={() => setOff(on ? [...off, lane] : off.filter((k) => k !== lane))}
          >
            <Video className="size-3.5" /> {name(c.channel)}
          </Chip>
        );
      })}
    </Bar>
  );
}

function ShowChips({
  map,
  sensors,
  showMap,
  showSensors,
}: {
  map: Toggle;
  sensors?: Toggle;
  showMap: boolean;
  showSensors: boolean;
}) {
  return (
    <Bar>
      {showMap ? (
        <Chip on={map.on} onClick={() => map.set(!map.on)}>
          <MapIcon className="size-3.5" /> {m.common_term_map()}
        </Chip>
      ) : null}
      {showSensors && sensors ? (
        <Chip on={sensors.on} onClick={() => sensors.set(!sensors.on)}>
          <ChartLine className="size-3.5" /> {m.common_term_sensors()}
        </Chip>
      ) : null}
    </Bar>
  );
}

function Photos({
  photos,
  name,
  onZoom,
  url,
}: {
  photos: Media[];
  name: (channel: number | null) => string;
  onZoom: (id: string) => void;
  url: (id: string) => string;
}) {
  if (photos.length === 0) return null;
  return (
    <div className="grid grid-cols-3 gap-2">
      {photos.map((photo) => (
        <button
          key={photo.id}
          type="button"
          onClick={() => onZoom(photo.id)}
          className="cursor-zoom-in"
        >
          <img
            src={url(photo.id)}
            alt={name(photo.channel)}
            className="aspect-video w-full rounded-lg border border-border object-cover"
          />
        </button>
      ))}
    </div>
  );
}

export function FootageVideo({
  source,
  me,
  clips,
  waiting,
  photos,
  name,
  state,
  map,
  sensors,
  mapTile,
  ticks,
  clock,
  onFrame,
  onPlay,
}: {
  source: FootageSource;
  me?: Me;
  clips: Media[];
  waiting: Media[];
  photos: Media[];
  name: (channel: number | null) => string;
  state: VideoState;
  map: Toggle;
  /** The sensors' switch; absent when the caller lays the sensors out itself. */
  sensors?: Toggle;
  mapTile: ReactNode;
  ticks: Tick[];
  clock: EventClock;
  onFrame?: (frame: Frame | null) => void;
  onPlay?: () => void;
}) {
  const show = source.show ?? { map: true, sensors: true };
  const lanes = [...new Map(clips.map((c) => [laneOf(c), c])).values()];
  const shown = clips.filter((c) => !state.off.includes(laneOf(c))).map((c) => c.id);
  const url = (id: string) => source.src?.(id) ?? `/v1/media/${id}/file`;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <LaneChips lanes={lanes} state={state} name={name} />
        <ShowChips map={map} sensors={sensors} showMap={show.map} showSensors={show.sensors} />
      </div>
      {clips.length === 0 && waiting[0] ? (
        <p className="text-label text-muted-foreground">
          {m.events_text_clip_coming({ time: timeOf(waiting[0].startedAt) })}
        </p>
      ) : null}
      {clips.length > 0 ? (
        <EventPlayer
          parts={clips.map((c) => ({
            id: c.id,
            src: url(c.id),
            startedAt: c.startedAt,
            durationMs: c.durationMs,
            label: name(c.channel),
            lane: laneOf(c),
          }))}
          shown={shown}
          mayDownload={me ? can(me, 'media.download') : false}
          ticks={ticks}
          control={clock.player}
          onTime={clock.setNow}
          onFrame={onFrame}
          onPlay={onPlay}
          beside={map.on ? mapTile : undefined}
        />
      ) : map.on ? (
        <div className="aspect-video max-h-[70vh] w-full overflow-hidden rounded-lg">{mapTile}</div>
      ) : null}
      <Photos photos={photos} name={name} onZoom={state.setZoomed} url={url} />
      <Lightbox
        src={state.zoomed ? url(state.zoomed) : null}
        alt={m.common_term_photo()}
        onClose={() => state.setZoomed(null)}
      />
    </div>
  );
}
