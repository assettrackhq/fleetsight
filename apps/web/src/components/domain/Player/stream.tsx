// One video element for a live stream, and one for a file that already exists.
// Live is the hard case: the playlist appears only once the camera has dialled in.

import { type ReactNode, type RefObject, useEffect, useRef, useState } from 'react';
import { Camera, Loader2, Maximize2, Pause, Play } from '@/components/icons';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { fullscreen, SHOWN_ON_HOVER, snap, TOOL, Tool } from '../chrome';
import { startStream } from './play';

/** How long a tool's word stays over the picture. */
const SAY_MS = 1500;

/** How far the picture has played and how much is loaded from its start, in seconds. */
function timesOf(video: HTMLVideoElement) {
  const b = video.buffered;
  return { played: video.currentTime, loaded: b.length ? b.end(b.length - 1) : 0 };
}

/** A word over the picture for a moment, so a click on a tool visibly did something. */
function useSay() {
  const [said, setSaid] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const say = (word: string) => {
    setSaid(word);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setSaid(null), SAY_MS);
  };
  return [said, say] as const;
}

/** Paused live is a still frame; playing again goes back to now, not to where it stopped. A card
 * goes on from where it was. */
function resume(video: HTMLVideoElement, fromStart: boolean) {
  if (fromStart) return void video.play().catch(() => {});
  const edge = video.seekable.length ? video.seekable.end(video.seekable.length - 1) : 0;
  if (edge) video.currentTime = Math.max(0, edge - 1);
  void video.play().catch(() => {});
}

/** The wait is the normal case, not a failure: say what is happening instead of a black square. */
function Connecting() {
  return (
    <div className="pointer-events-none absolute inset-0 grid place-items-center gap-1 text-media-ink/70">
      <div className="flex flex-col items-center gap-1.5">
        <Loader2 className="size-5 animate-spin" />
        <p className="text-caption">{m.parts_badge_connecting_now()}</p>
      </div>
    </div>
  );
}

function Said({ word }: { word: string }) {
  return (
    <div className="pointer-events-none absolute inset-0 grid place-items-center">
      <span className="rounded-md bg-media-scrim/70 px-2.5 py-1 text-label font-medium text-media-ink">
        {word}
      </span>
    </div>
  );
}

type Quality = { sd: boolean; onToggle: () => void; disabled?: string };

function QualityButton({ quality, say }: { quality: Quality; say: (word: string) => void }) {
  const current = quality.sd ? m.common_term_sd() : m.common_term_hd();
  const target = quality.sd ? m.parts_tip_switch_to_hd() : m.parts_tip_switch_to_sd();
  return (
    <button
      type="button"
      title={quality.disabled ?? target}
      aria-label={m.parts_tip_quality_switch({ current, target })}
      disabled={quality.disabled !== undefined}
      onClick={(e) => {
        e.stopPropagation();
        quality.onToggle();
        say(quality.sd ? m.parts_receipt_switching_to_hd() : m.parts_receipt_switching_to_sd());
      }}
      className={cn(TOOL, 'text-micro font-bold tracking-wide')}
    >
      {quality.sd ? m.common_term_sd() : m.common_term_hd()}
    </button>
  );
}

/** The cross alone at the top; everything that acts on the picture along the bottom. */
function Controls({
  video,
  frame,
  name,
  held,
  playing,
  size,
  actions,
  quality,
  onToggle,
  say,
}: {
  video: RefObject<HTMLVideoElement | null>;
  frame: RefObject<HTMLDivElement | null>;
  name: string;
  held: boolean;
  playing: boolean;
  size: string | null;
  actions?: ReactNode;
  quality?: Quality;
  onToggle: () => void;
  say: (word: string) => void;
}) {
  return (
    <>
      {actions ? (
        <div className={cn('absolute top-2 right-2 transition-opacity', SHOWN_ON_HOVER)}>
          {actions}
        </div>
      ) : null}
      <div
        className={cn(
          'pointer-events-none absolute inset-x-2 bottom-2 flex items-center transition-opacity [&>*]:pointer-events-auto',
          held ? 'opacity-100' : SHOWN_ON_HOVER,
        )}
      >
        <Tool label={held ? m.common_button_play() : m.common_button_pause()} onClick={onToggle}>
          {held ? <Play className="size-4 translate-x-px" /> : <Pause className="size-4" />}
        </Tool>
        <div className="ml-auto flex items-center gap-1.5">
          <Tool
            label={m.common_button_screenshot()}
            onClick={() => {
              snap(video.current, name);
              say(m.parts_receipt_screenshot_saved());
            }}
            disabled={!playing && !held}
          >
            <Camera className="size-4" />
          </Tool>
          {size ? (
            <span className="tabular-nums pointer-events-none! rounded-full bg-media-scrim/55 px-2 py-0.5 text-micro font-medium text-media-ink/80">
              {size}
            </span>
          ) : null}
          {quality ? <QualityButton quality={quality} say={say} /> : null}
          <Tool label={m.common_button_full_screen()} onClick={() => fullscreen(frame.current)}>
            <Maximize2 className="size-3.5" />
          </Tool>
        </div>
      </div>
    </>
  );
}

export function Stream({
  url,
  muted = true,
  controls = true,
  name = 'live',
  actions,
  quality,
  className,
  onLive,
  onHeld,
  onBytes,
  onFail,
  fromStart = false,
  onTime,
}: {
  url: string;
  /** A card's playback rather than live: from its start and held ahead; it is sought from outside. */
  fromStart?: boolean;
  /** Told the seconds played and loaded from the start, as the picture moves and segments land. */
  onTime?: (played: number, loaded: number) => void;
  onLive?: (live: boolean) => void;
  /** Told when the picture is paused by hand and played again. */
  onHeld?: (held: boolean) => void;
  /** Told the bytes fetched so far, as each segment arrives. */
  onBytes?: (bytes: number) => void;
  /** The playlist never came in time: the tile shows why instead of spinning. */
  onFail?: () => void;
  muted?: boolean;
  /** Our controls over the picture: pause, screenshot, full screen, and `actions`. */
  controls?: boolean;
  /** What a screenshot is named after: the unit and the camera. */
  name?: string;
  /** More controls on the picture, such as stopping a recording, at the right end. */
  actions?: ReactNode;
  /** The camera's smaller second stream instead of its main one, and switching between them. */
  quality?: Quality;
  className?: string;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const [playing, setPlaying] = useState(false);
  // What the camera actually sends: the only way to tell SD from HD on a small tile.
  const [size, setSize] = useState<string | null>(null);
  const [held, setHeldState] = useState(false);
  const told = useRef({ onLive, onHeld, onFail });
  told.current = { onLive, onHeld, onFail };
  const setHeld = (yes: boolean) => {
    setHeldState(yes);
    onHeld?.(yes);
  };
  const [said, say] = useSay();
  const toggle = () => {
    const video = ref.current;
    if (!video) return;
    if (held) resume(video, fromStart);
    else video.pause();
    setHeld(!held);
  };

  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    setPlaying(false);
    setHeldState(false);
    told.current.onHeld?.(false);
    told.current.onLive?.(false);
    setSize(null);
    return startStream(video, url, onBytes, fromStart, () => told.current.onFail?.());
  }, [url, onBytes, fromStart]);
  const tell = (video: HTMLVideoElement) => {
    const now = timesOf(video);
    onTime?.(now.played, now.loaded);
  };

  return (
    <div ref={frame} className={cn('group/video relative size-full bg-media-backdrop', className)}>
      <video
        ref={ref}
        muted={muted}
        playsInline
        onClick={controls ? toggle : undefined}
        onPlaying={() => {
          setPlaying(true);
          onLive?.(true);
        }}
        onWaiting={() => {
          setPlaying(false);
          onLive?.(false);
        }}
        onTimeUpdate={fromStart ? (e) => tell(e.currentTarget) : undefined}
        onProgress={fromStart ? (e) => tell(e.currentTarget) : undefined}
        onResize={(e) => {
          const v = e.currentTarget;
          setSize(v.videoWidth ? `${v.videoWidth}×${v.videoHeight}` : null);
        }}
        className={cn('size-full object-contain', controls && 'cursor-pointer')}
      />
      {playing || held ? null : <Connecting />}
      {said ? <Said word={said} /> : null}
      {controls ? (
        <Controls
          video={ref}
          frame={frame}
          name={name}
          held={held}
          playing={playing}
          size={size}
          actions={actions}
          quality={quality}
          onToggle={toggle}
          say={say}
        />
      ) : null}
    </div>
  );
}
