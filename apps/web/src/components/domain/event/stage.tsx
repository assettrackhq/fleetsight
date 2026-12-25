// What sits over the player's picture: each tile's name, and the bar of controls along the
// bottom on a shade, the way a video site lays them out.

import { Children, type ReactNode } from 'react';
import { Maximize2, Minimize2, Pause, Play, Tiles, Volume2, VolumeX } from '@/components/icons';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';

/** Lifts a map tile's credits over StageControls, which lie on the tile's foot and take its clicks. */
export const CREDITS_UP =
  '[&_.maplibregl-ctrl-bottom-left]:bottom-20! [&_.maplibregl-ctrl-bottom-left]:max-w-full! [&_.maplibregl-ctrl-bottom-left]:leading-4!';

export function StageControls({
  playing,
  muted,
  full,
  rate,
  alone,
  onToggle,
  onMute,
  onRate,
  onAll,
  onFull,
  children,
}: {
  playing: boolean;
  muted: boolean;
  full: boolean;
  rate: number;
  /** One tile is watched alone: a button brings the others back. */
  alone: boolean;
  onToggle: () => void;
  onMute: () => void;
  onRate: () => void;
  onAll: () => void;
  onFull: () => void;
  /** The scrubber, then the time readout. */
  children: ReactNode;
}) {
  const [scrubber, time] = Children.toArray(children);
  return (
    // They stay while paused and fade under a playing video until the pointer comes in.
    <div
      className={cn(
        'absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-media-scrim/85 via-media-scrim/50 to-transparent px-3 pt-8 pb-2 text-media-ink transition-opacity',
        playing &&
          'opacity-0 group-hover/stage:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100',
      )}
    >
      {scrubber}
      <div className="flex items-center gap-1">
        <Control
          label={playing ? m.common_button_pause() : m.common_button_play()}
          onClick={onToggle}
        >
          {playing ? <Pause className="size-4.5" /> : <Play className="size-4.5" />}
        </Control>
        <Control
          label={muted ? m.common_button_sound_on() : m.common_button_mute()}
          onClick={onMute}
        >
          {muted ? <VolumeX className="size-4.5" /> : <Volume2 className="size-4.5" />}
        </Control>
        {time}
        <span className="ml-auto flex items-center gap-1">
          {alone ? (
            <Control label={m.events_button_show_every_camera()} onClick={onAll}>
              <Tiles className="size-4" />
            </Control>
          ) : null}
          <button
            type="button"
            onClick={onRate}
            title={m.common_term_speed()}
            aria-label={m.events_tip_speed_rate({ rate })}
            className="tabular-nums h-control rounded-md px-2 text-label font-semibold hover:bg-media-ink/15"
          >
            {rate}×
          </button>
          <Control
            label={full ? m.events_button_leave_full_screen() : m.common_button_full_screen()}
            onClick={onFull}
          >
            {full ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
          </Control>
        </span>
      </div>
    </div>
  );
}

/** A tile's name in its corner; a click watches that tile alone, another brings the rest back. */
export function TileName({
  label,
  alone,
  onClick,
}: {
  label: string;
  alone: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={
        alone ? m.events_button_show_every_camera() : m.events_tip_watch_alone({ camera: label })
      }
      className="absolute top-2 left-2 z-1 rounded-md bg-media-scrim/55 px-1.5 py-0.5 text-caption font-medium text-media-ink hover:bg-media-scrim/75"
    >
      {label}
    </button>
  );
}

function Control({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      className="grid size-control pointer-coarse:size-11 shrink-0 place-items-center rounded-md hover:bg-media-ink/15 focus-visible:outline-2 focus-visible:outline-media-ink"
    >
      {children}
    </button>
  );
}
