// A file already on disk, played with our own controls laid over the picture.

import { useRef, useState, type VideoHTMLAttributes } from 'react';
import { Camera, Maximize2, Pause, Play, VideoOff, Volume2, VolumeX } from '@/components/icons';
import { SECOND_MS } from '@/domain/time';
import { clockExact, mmss } from '@/format';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { fullscreen, Scrubber, SHOWN_ON_HOVER, snap, Tool } from '../chrome';

/**
 * A file on disk, with our controls over it: play, a seek bar, the time, sound, a screenshot and
 * full screen. `videoProps` reaches the element, for a player that others follow.
 */
export function FilePlayer({
  src,
  name = 'clip',
  autoPlay = false,
  muted: startMuted = false,
  controls = true,
  label,
  startedAt,
  className,
  onVideo,
  videoProps,
}: {
  src: string;
  name?: string;
  autoPlay?: boolean;
  muted?: boolean;
  /** Off for a camera that follows another's controls. */
  controls?: boolean;
  /** Written in the corner over the picture: the camera. */
  label?: string;
  /** When the file's first frame was taken: the bar then reads the time of day it shows. */
  startedAt?: string;
  className?: string;
  onVideo?: (video: HTMLVideoElement | null) => void;
  videoProps?: VideoHTMLAttributes<HTMLVideoElement>;
}) {
  const ref = useRef<HTMLVideoElement | null>(null);
  const frame = useRef<HTMLDivElement>(null);
  const [broken, setBroken] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [t, setT] = useState(0);
  const [length, setLength] = useState(0);
  const [muted, setMuted] = useState(startMuted);
  if (broken) {
    return (
      <div
        className={cn(
          'grid aspect-video w-full place-items-center gap-1.5 rounded-lg border border-border bg-muted/40 text-muted-foreground',
          className,
        )}
      >
        <VideoOff className="size-5" />
        <p className="text-label">{m.parts_empty_file_gone()}</p>
      </div>
    );
  }
  const toggle = () => {
    const v = ref.current;
    if (!v) return;
    if (v.paused) void v.play().catch(() => {});
    else v.pause();
  };
  const seek = (s: number) => {
    if (ref.current) ref.current.currentTime = s;
    setT(s);
  };
  return (
    <div
      ref={frame}
      className={cn(
        'group/video relative aspect-video w-full overflow-hidden rounded-lg bg-media-backdrop',
        className,
      )}
    >
      <video
        {...videoProps}
        ref={(el) => {
          ref.current = el;
          onVideo?.(el);
        }}
        src={src}
        autoPlay={autoPlay}
        muted={muted}
        playsInline
        onClick={controls ? toggle : undefined}
        onError={(e) => {
          setBroken(true);
          videoProps?.onError?.(e);
        }}
        onPlay={(e) => {
          setPlaying(true);
          videoProps?.onPlay?.(e);
        }}
        onPause={(e) => {
          setPlaying(false);
          videoProps?.onPause?.(e);
        }}
        onTimeUpdate={(e) => {
          setT(e.currentTarget.currentTime);
          videoProps?.onTimeUpdate?.(e);
        }}
        onLoadedMetadata={(e) => {
          setLength(e.currentTarget.duration || 0);
          videoProps?.onLoadedMetadata?.(e);
        }}
        className="size-full cursor-pointer object-contain"
      />
      {label ? (
        <span className="pointer-events-none absolute top-1.5 left-1.5 rounded-md bg-media-scrim/55 px-1.5 py-0.5 text-caption font-medium text-media-ink">
          {label}
        </span>
      ) : null}
      {playing || !controls ? null : (
        <button
          type="button"
          aria-label={m.common_button_play()}
          onClick={toggle}
          className="absolute top-1/2 left-1/2 grid size-12 -translate-x-1/2 -translate-y-1/2 cursor-pointer place-items-center rounded-full bg-media-scrim/55 text-media-ink backdrop-blur-sm transition-transform hover:scale-105"
        >
          <Play className="size-5 translate-x-0.5" />
        </button>
      )}
      <div
        hidden={!controls}
        className={cn(
          'pointer-events-none absolute inset-x-0 bottom-0 space-y-1 bg-gradient-to-t [&>*]:pointer-events-auto from-media-scrim/75 to-transparent px-2 pt-6 pb-2 transition-opacity',
          playing ? SHOWN_ON_HOVER : 'opacity-100',
        )}
      >
        <Scrubber value={t} max={length} onSeek={seek} />
        <div className="flex items-center gap-1.5">
          <Tool label={playing ? m.common_button_pause() : m.common_button_play()} onClick={toggle}>
            {playing ? <Pause className="size-4" /> : <Play className="size-4 translate-x-px" />}
          </Tool>
          <span className="tabular-nums text-caption font-medium text-media-ink/90">
            {startedAt ? (
              <>
                {clockExact(new Date(Date.parse(startedAt) + t * SECOND_MS).toISOString())}
                <span className="text-media-ink/60">
                  {' '}
                  · {mmss(t * SECOND_MS)} / {mmss(length * SECOND_MS)}
                </span>
              </>
            ) : (
              `${mmss(t * SECOND_MS)} / ${mmss(length * SECOND_MS)}`
            )}
          </span>
          <span className="flex-1" />
          <Tool
            label={muted ? m.common_button_sound_on() : m.common_button_mute()}
            onClick={() => setMuted(!muted)}
          >
            {muted ? <VolumeX className="size-4" /> : <Volume2 className="size-4" />}
          </Tool>
          <Tool label={m.common_button_screenshot()} onClick={() => snap(ref.current, name)}>
            <Camera className="size-4" />
          </Tool>
          <Tool label={m.common_button_full_screen()} onClick={() => fullscreen(frame.current)}>
            <Maximize2 className="size-3.5" />
          </Tool>
        </div>
      </div>
    </div>
  );
}

/** A clip that is already on disk. No retry: either the file is there or it is gone. */
export function Clip({
  src,
  startedAt,
  className,
}: {
  src: string;
  startedAt?: string;
  className?: string;
}) {
  return <FilePlayer src={src} startedAt={startedAt} className={className} />;
}
