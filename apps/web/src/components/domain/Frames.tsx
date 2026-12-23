import { type ReactNode, useEffect, useRef, useState } from 'react';
import { ImageOff, Loader2 } from '@/components/icons';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';

/**
 * Frames already taken from a clip, by file id, as object URLs of a small JPEG. A video element
 * fetches its file again on every mount, so a card that comes back after a page change would
 * download its clips anew; the picture taken the first time stands in for it instead.
 * note: lives for the tab only and is never evicted (≈30 KB a frame), a Cache API store is the upgrade.
 */
const stills = new Map<string, string>();
const STILL_WIDTH = 480;

/** Whether a file has a preview Frames can show: a photo itself, or a clip as its first still. */
export function hasFrame(kind: string): boolean {
  return kind === 'photo' || kind === 'clip';
}

function keep(id: string, video: HTMLVideoElement) {
  if (stills.has(id) || !video.videoWidth) return;
  const scale = Math.min(1, STILL_WIDTH / video.videoWidth);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(video.videoWidth * scale);
  canvas.height = Math.round(video.videoHeight * scale);
  canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height);
  canvas.toBlob((blob) => blob && stills.set(id, URL.createObjectURL(blob)), 'image/jpeg', 0.8);
}

/**
 * The first frame of each camera, up to four in a grid, standing in for a thumbnail: the browser
 * fetches only the start of each file. A file that will not load, or a card with none, shows a
 * plain "No preview" instead of a broken image, so the card keeps its shape.
 */
export function Frames({
  files,
  className,
  children,
}: {
  files: { id: string; kind: string }[];
  className?: string;
  /** Laid over the frames: a play mark, a length. */
  children?: ReactNode;
}) {
  const [failed, setFailed] = useState<string[]>([]);
  // A grid of cards would ask for every file at once; a card asks only when it comes within a
  // screen of view, so the top of the page fills first. Once asked, it stays.
  const box = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(() => files.slice(0, 4).every((f) => stills.has(f.id)));
  useEffect(() => {
    const el = box.current;
    if (!el || near) return;
    if (typeof IntersectionObserver === 'undefined') return setNear(true);
    const watch = new IntersectionObserver(
      (seen) => {
        if (seen.some((e) => e.isIntersecting)) setNear(true);
      },
      { rootMargin: '300px 0px' },
    );
    watch.observe(el);
    return () => watch.disconnect();
  }, [near]);
  const shown = files
    .filter((f) => hasFrame(f.kind))
    .slice(0, 4)
    .filter((f) => !failed.includes(f.id));
  const fail = (id: string) => setFailed((was) => [...was, id]);
  const [ready, setReady] = useState<string[]>([]);
  const done = (id: string) => setReady((was) => (was.includes(id) ? was : [...was, id]));
  const [kept] = useState(() => new Set(files.filter((f) => stills.has(f.id)).map((f) => f.id)));
  const waiting = shown.some((f) => !ready.includes(f.id) && !kept.has(f.id));
  return (
    <div
      ref={box}
      className={cn(
        // Rows of zero minimum and no overflow: a tall or odd-sized video cannot stretch the
        // frame past 16:9, so every card in a row stays the same height.
        // Dark in both themes, so the white labels laid over it read before the picture arrives.
        'relative grid aspect-video min-h-0 w-full grid-rows-[minmax(0,1fr)] gap-px overflow-hidden bg-media-backdrop',
        shown.length > 1 && 'grid-cols-2',
        shown.length > 2 && 'grid-rows-[repeat(2,minmax(0,1fr))]',
        className,
      )}
    >
      {waiting ? (
        <span
          role="status"
          aria-label={m.parts_tip_loading_preview()}
          className="absolute inset-0 grid place-items-center bg-media-ink/10 animate-pulse"
        >
          <Loader2 className="size-5 animate-spin text-media-ink/70" />
        </span>
      ) : null}
      {shown.length === 0 ? (
        <ImageOff
          aria-label={m.parts_tip_no_picture()}
          className="absolute top-1/2 left-1/2 size-5 -translate-1/2 text-media-ink/30"
        />
      ) : null}
      {(near ? shown : []).map((f) =>
        f.kind === 'photo' || kept.has(f.id) ? (
          <img
            key={f.id}
            src={kept.has(f.id) ? stills.get(f.id) : `/v1/media/${f.id}/file`}
            alt=""
            loading="lazy"
            onLoad={() => done(f.id)}
            onError={() => fail(f.id)}
            className="size-full min-h-0 object-cover"
          />
        ) : (
          <video
            key={f.id}
            src={`/v1/media/${f.id}/file#t=0.5`}
            preload="metadata"
            muted
            playsInline
            onLoadedData={(e) => {
              keep(f.id, e.currentTarget);
              done(f.id);
            }}
            onError={() => fail(f.id)}
            className="size-full min-h-0 object-cover"
          />
        ),
      )}
      {children}
    </div>
  );
}
