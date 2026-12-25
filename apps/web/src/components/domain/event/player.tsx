// Every camera of an event on one play bar: play, pause, seek and speed act on all of them, each
// clip shifted by how much later it began. The other events are marked on the bar.

import {
  type ReactNode,
  type RefObject,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { type Frame, Scrubber, snap, TOOL } from '@/components/domain/chrome';
import { ArrowDownToLine, Camera } from '@/components/icons';
import { SECOND_MS } from '@/domain/time';
import { clockExact, mmss } from '@/format';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { CREDITS_UP, StageControls, TileName } from './stage';

type Part = {
  id: string;
  src: string;
  startedAt: string;
  durationMs: number;
  label: string;
  /** The camera it came from: clips of one camera share a tile, each shown in its own stretch. */
  lane: string;
};
export type Tick = { at: number; label: string };

const RATES = [1, 2, 0.5];
/** A video further than this from where the bar says is moved; closer, it is left to play. */
const DRIFT_S = 0.4;

export const onScreen = (id: string, lane: string, shown: string[], only: string | null) =>
  shown.includes(id) && (!only || lane === only);
export const rebased = (t: number, from: number, to: number) => t + (from - to) / SECOND_MS;

export type PlayerControl = { seek: (at: number) => void };

export function EventPlayer({
  parts,
  ticks,
  control,
  onTime,
  onFrame,
  onPlay,
  shown,
  mayDownload = false,
  beside,
}: {
  /** One more tile in the grid, the size of a camera: the map. */
  beside?: ReactNode;
  parts: Part[];
  /** The cameras on screen; hidden ones keep time so they come back in step. */
  shown: string[];
  mayDownload?: boolean;
  /** Moves the video to a moment from outside, without echoing it back through `onTime`. */
  control?: RefObject<PlayerControl | null>;
  /** Other events in the same stretch; a click jumps the video there. */
  ticks: Tick[];
  /** The moment on screen, in epoch ms, a few times a second. */
  onTime?: (at: number) => void;
  /** The picture size of the camera in front: the one watched alone, else the first; null until known. */
  onFrame?: (frame: Frame | null) => void;
  onPlay?: () => void;
}) {
  const zero = Math.min(...parts.map((p) => Date.parse(p.startedAt)));
  const fromOf = (at: string) => (Date.parse(at) - zero) / SECOND_MS;
  /** Whether the clip covers the moment `at`, in seconds on the bar. */
  const atOf = (p: Part, at: number) =>
    at >= fromOf(p.startedAt) && at <= fromOf(p.startedAt) + p.durationMs / SECOND_MS;
  const span = Math.max(1, ...parts.map((p) => Date.parse(p.startedAt) + p.durationMs)) - zero;
  const vids = useRef<(HTMLVideoElement | null)[]>([]);
  const box = useRef<HTMLDivElement>(null);
  const clock = useRef({ t: 0, playing: false, rate: 1, last: 0, zero });
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [rate, setRate] = useState(1);
  // One tile per camera, its clips in the order they were taken.
  const lanes = [...new Set(parts.map((p) => p.lane))].map((key) =>
    parts.map((p, i) => ({ p, i })).filter(({ p }) => p.lane === key),
  );
  // One tile watched alone, by its lane or 'map'; the others keep time so they come back in step.
  const [solo, setSolo] = useState<string | null>(null);
  const visible = lanes.filter((lane) => lane.some(({ p }) => shown.includes(p.id)));
  const keys = [...visible.map((lane) => lane[0]?.p.lane ?? ''), ...(beside ? ['map'] : [])];
  const only = solo && keys.includes(solo) ? solo : null;
  const report = useRef(onTime);
  report.current = onTime;
  const told = useRef(-1);
  function move(seconds: number) {
    clock.current.t = Math.max(0, Math.min(span / SECOND_MS, seconds));
    told.current = clock.current.t;
    setT(clock.current.t);
    sync();
  }
  useImperativeHandle(control, () => ({ seek: (at: number) => move((at - zero) / SECOND_MS) }));

  function sync() {
    const c = clock.current;
    for (const [i, p] of parts.entries()) {
      const v = vids.current[i];
      if (!v) continue;
      const want = c.t - fromOf(p.startedAt);
      const end = v.duration || p.durationMs / SECOND_MS;
      if (want < 0 || want > end) {
        if (!v.paused) v.pause();
        continue;
      }
      if (Math.abs(v.currentTime - want) > DRIFT_S) v.currentTime = want;
      v.playbackRate = c.rate;
      if (c.playing && v.paused) void v.play().catch(() => {});
      if (!c.playing && !v.paused) v.pause();
    }
  }

  // One clock for every camera: it waits while a camera that should be showing is still loading.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the loop reads refs; restarting it per render would stutter
  useEffect(() => {
    const c = clock.current;
    if (c.zero !== zero) {
      c.t = rebased(c.t, c.zero, zero);
      told.current = told.current < 0 ? -1 : rebased(told.current, c.zero, zero);
      c.zero = zero;
      setT(c.t);
    }
    let frame = 0;
    let painted = 0;
    const tick = (now: number) => {
      if (c.playing) {
        const dt = (now - c.last) / SECOND_MS;
        const waiting = parts.some((p, i) => {
          if (!onScreen(p.id, p.lane, shown, only)) return false;
          const v = vids.current[i];
          const want = c.t - fromOf(p.startedAt);
          return (
            v && want >= 0 && want <= (v.duration || p.durationMs / SECOND_MS) && v.readyState < 3
          );
        });
        if (!waiting) c.t = Math.min(span / SECOND_MS, c.t + dt * c.rate);
        if (c.t >= span / SECOND_MS) {
          c.playing = false;
          setPlaying(false);
        }
        sync();
      }
      c.last = now;
      if (now - painted > 120) {
        painted = now;
        setT(c.t);
        // Only a moment the video moved to is news; a still clock would undo an outside seek.
        if (c.t !== told.current) {
          told.current = c.t;
          report.current?.(zero + c.t * SECOND_MS);
        }
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [zero, span, parts.length, only, shown.join(',')]);

  function toggle() {
    const c = clock.current;
    if (!c.playing && c.t >= span / SECOND_MS) c.t = 0;
    c.playing = !c.playing;
    setPlaying(c.playing);
    sync();
    if (c.playing) onPlay?.();
  }
  function seek(seconds: number) {
    move(seconds);
    report.current?.(zero + clock.current.t * SECOND_MS);
  }
  function nextRate() {
    const r = RATES[(RATES.indexOf(rate) + 1) % RATES.length] ?? 1;
    clock.current.rate = r;
    setRate(r);
    sync();
  }

  const [full, setFull] = useState(false);
  useEffect(() => {
    const on = () => setFull(document.fullscreenElement === box.current);
    document.addEventListener('fullscreenchange', on);
    return () => document.removeEventListener('fullscreenchange', on);
  }, []);
  const [muted, setMuted] = useState(false);
  const count = only ? 1 : keys.length;
  // One tile fills the stage, up to four sit two by two, more go three across.
  const cols = count <= 1 ? 1 : count <= 4 ? 2 : 3;
  const rows = Math.ceil(Math.max(1, count) / cols);
  // The last tile takes what is left of its row, so three tiles leave no empty corner.
  const last = only ?? keys[keys.length - 1];
  const fill = cols - ((count - 1) % cols);
  const spread = (key: string) =>
    key === last && fill > 1 ? { gridColumn: `span ${fill}` } : undefined;
  const hidden = (key: string) => (only ? only !== key : !keys.includes(key));
  const focus = (key: string) => setSolo(only === key ? null : key);
  const [frames, setFrames] = useState<Record<string, Frame>>({});
  const front = visible.find((lane) => lane[0]?.p.lane === (only ?? keys[0]));
  const inFront = (front?.find(({ p }) => atOf(p, t)) ?? front?.[0])?.p.id;
  const picture = inFront ? (frames[inFront] ?? null) : null;
  const tell = useRef(onFrame);
  tell.current = onFrame;
  useEffect(() => tell.current?.(picture), [picture]);

  return (
    // The cameras, the map and the controls are one picture, as on a video site: the stage keeps
    // 16:9 up to a height that leaves room for the page, and the tiles share it.
    <div
      ref={box}
      className={cn(
        'group/stage relative w-full overflow-hidden bg-media-backdrop',
        full ? 'h-screen' : 'aspect-video max-h-[70vh] rounded-lg',
      )}
    >
      <div
        className="absolute inset-0 grid gap-px"
        style={{
          gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
          gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))`,
        }}
      >
        {lanes.map((lane) => {
          // The clip of this camera that covers the moment on the bar; none is a gap, shown black.
          const active = lane.find(({ p }) => atOf(p, t));
          const first = lane[0]?.p;
          if (!first) return null;
          return (
            <div
              key={first.lane}
              style={spread(first.lane)}
              className={cn(
                'group relative min-h-0 min-w-0 overflow-hidden',
                hidden(first.lane) && 'hidden',
              )}
            >
              {lane.map(({ p, i }) => (
                <video
                  key={p.id}
                  ref={(el) => {
                    vids.current[i] = el;
                  }}
                  src={p.src}
                  playsInline
                  muted={muted || p.lane !== front?.[0]?.p.lane}
                  preload="auto"
                  onLoadedMetadata={(e) => {
                    const { videoWidth: width, videoHeight: height } = e.currentTarget;
                    if (height) setFrames((all) => ({ ...all, [p.id]: { width, height } }));
                  }}
                  onClick={toggle}
                  onDoubleClick={() => focus(first.lane)}
                  className={cn(
                    'absolute inset-0 size-full cursor-pointer object-contain',
                    active?.p.id !== p.id && 'invisible',
                  )}
                />
              ))}
              {active ? null : (
                <button
                  type="button"
                  onClick={toggle}
                  onDoubleClick={() => focus(first.lane)}
                  className="absolute inset-0 grid cursor-pointer place-items-center text-label text-media-ink/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                >
                  {m.events_text_no_video_here()}
                </button>
              )}
              <TileName
                label={first.label}
                alone={only === first.lane}
                onClick={() => focus(first.lane)}
              />
              {active ? (
                <span className="absolute top-2 right-2 flex gap-1 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100">
                  <button
                    type="button"
                    title={m.common_button_screenshot()}
                    aria-label={m.events_tip_screenshot_camera({ camera: first.label })}
                    onClick={() => snap(vids.current[active.i], first.label)}
                    className={cn(TOOL, 'size-control-sm')}
                  >
                    <Camera className="size-3.5" />
                  </button>
                  {mayDownload ? (
                    <a
                      href={`${active.p.src}${active.p.src.includes('?') ? '&' : '?'}download=1`}
                      title={m.common_button_download()}
                      aria-label={m.events_tip_download_camera({ camera: first.label })}
                      className={cn(TOOL, 'size-control-sm')}
                    >
                      <ArrowDownToLine className="size-3.5" />
                    </a>
                  ) : null}
                </span>
              ) : null}
            </div>
          );
        })}
        {beside ? (
          <div
            style={spread('map')}
            className={cn('relative min-h-0 min-w-0', CREDITS_UP, hidden('map') && 'hidden')}
          >
            {beside}
            <TileName
              label={m.common_term_map()}
              alone={only === 'map'}
              onClick={() => focus('map')}
            />
          </div>
        ) : null}
      </div>

      <StageControls
        playing={playing}
        muted={muted}
        full={full}
        rate={rate}
        alone={only !== null}
        onToggle={toggle}
        onMute={() => setMuted(!muted)}
        onRate={nextRate}
        onAll={() => setSolo(null)}
        onFull={() =>
          document.fullscreenElement
            ? void document.exitFullscreen()
            : void box.current?.requestFullscreen()
        }
      >
        <Scrubber
          value={t}
          max={span / SECOND_MS}
          onSeek={seek}
          marks={ticks.map((k) => ({ at: (k.at - zero) / SECOND_MS, label: k.label }))}
        />
        <span className="tabular-nums ml-1 min-w-0 truncate text-label">
          {mmss(t * SECOND_MS)} / {mmss(span)}
          <span className="text-media-ink/60">
            {' · '}
            {clockExact(new Date(zero + t * SECOND_MS).toISOString())}
          </span>
        </span>
      </StageControls>
    </div>
  );
}
