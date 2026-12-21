// What every video here is driven with instead of the browser's own controls: round buttons laid
// over the picture, a seek bar of our own, and a screenshot of the frame on screen.

import type { ReactNode } from 'react';
import { useRef } from 'react';
import { SECOND_MS } from '@/domain/time';
import { mmss } from '@/format';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';

/** The pixel size of the video frame on screen, as the player reports it. */
export type Frame = { width: number; height: number };

/** Controls that keep out of the picture until the pointer is over it; always there on touch. */
export const SHOWN_ON_HOVER =
  'opacity-0 group-hover/video:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100';

/** A control over the picture: legible on any frame, dark or bright. */
export const TOOL =
  'grid size-control pointer-coarse:size-11 shrink-0 cursor-pointer place-items-center rounded-full bg-black/55 text-white ring-1 ring-white/15 backdrop-blur-sm transition-colors hover:bg-black/75 focus-visible:outline-2 focus-visible:outline-white disabled:cursor-not-allowed disabled:opacity-40';

export function Tool({
  label,
  onClick,
  children,
  className,
  disabled,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
  className?: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={(e) => {
        // The picture under it toggles play on a click; a control must not do that too.
        e.stopPropagation();
        onClick();
      }}
      className={cn(TOOL, className)}
    >
      {children}
    </button>
  );
}

/** Save the frame on screen as a picture, named after what it shows and when. */
export function snap(video: HTMLVideoElement | null | undefined, name: string) {
  if (!video?.videoWidth) return;
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  canvas.getContext('2d')?.drawImage(video, 0, 0);
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
  const link = document.createElement('a');
  link.download = `${name.replace(/[^\w-]+/g, '-')}-${stamp}.png`;
  link.href = canvas.toDataURL('image/png');
  link.click();
}

/** Full screen for the frame around a video, so our controls come along; again to leave. */
export function fullscreen(el: HTMLElement | null) {
  if (document.fullscreenElement) void document.exitFullscreen();
  else void el?.requestFullscreen();
}

/**
 * A seek bar: drag anywhere on it, or use the arrow keys. `marks` are moments drawn on it that
 * a click jumps to. Times are seconds from its start.
 */
export function Scrubber({
  value,
  max,
  onSeek,
  marks = [],
  className,
}: {
  value: number;
  max: number;
  onSeek: (seconds: number) => void;
  marks?: { at: number; label: string }[];
  className?: string;
}) {
  const bar = useRef<HTMLDivElement>(null);
  const share = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
  const at = (x: number) => {
    const r = bar.current?.getBoundingClientRect();
    return r?.width ? Math.min(1, Math.max(0, (x - r.left) / r.width)) * max : 0;
  };
  return (
    <div className={cn('group/bar relative', className)}>
      <div
        ref={bar}
        role="slider"
        tabIndex={0}
        aria-label={m.common_term_position()}
        aria-valuemin={0}
        aria-valuemax={Math.round(max)}
        aria-valuenow={Math.round(value)}
        aria-valuetext={m.parts_text_time_of({
          at: mmss(value * SECOND_MS),
          total: mmss(max * SECOND_MS),
        })}
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => {
          e.stopPropagation();
          e.currentTarget.setPointerCapture(e.pointerId);
          onSeek(at(e.clientX));
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) onSeek(at(e.clientX));
        }}
        onKeyDown={(e) => {
          const step = e.shiftKey ? 10 : 2;
          if (e.key === 'ArrowRight') onSeek(Math.min(max, value + step));
          else if (e.key === 'ArrowLeft') onSeek(Math.max(0, value - step));
          else return;
          e.preventDefault();
        }}
        className="group/slider relative flex h-4 cursor-pointer touch-none items-center outline-none"
      >
        <div className="relative h-1 w-full overflow-hidden rounded-full bg-white/30 transition-[height] group-hover/bar:h-1.5">
          <div
            className="absolute inset-y-0 left-0 bg-accent"
            style={{ width: `${share * 100}%` }}
          />
        </div>
        <span
          className="pointer-events-none absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 scale-0 rounded-full bg-white shadow transition-transform group-hover/bar:scale-100 group-focus-visible/slider:scale-100"
          style={{ left: `${share * 100}%` }}
        />
      </div>
      {marks
        .filter((mark) => mark.at >= 0 && mark.at <= max)
        .map((mark) => (
          <button
            type="button"
            key={`${mark.at}-${mark.label}`}
            title={`${mark.label} · ${mmss(mark.at * SECOND_MS)}`}
            aria-label={mark.label}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onSeek(mark.at);
            }}
            className="absolute -top-0.5 size-2 -translate-x-1/2 rotate-45 bg-danger"
            style={{ left: `${max > 0 ? (mark.at / max) * 100 : 0}%` }}
          />
        ))}
    </div>
  );
}
