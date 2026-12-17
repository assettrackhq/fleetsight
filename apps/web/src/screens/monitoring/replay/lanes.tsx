// The playback's panel under the map: the units and the span, the clock's bar and a bar per unit,
// all on one window of time. A pinch or Ctrl with the wheel zooms that window around the pointer,
// a sideways scroll pans it, and a double click on the clock's bar goes back to the whole span.

import { type ReactNode, useEffect, useRef, useState } from 'react';
import { type Nav, type Span, useWheelNav } from '@/charts/zoom';
import { Pause, Play } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { iso } from '@/domain/time';
import { clockExact, dayShort } from '@/format';
import { cn } from '@/lib/cn';
import { keysFree } from '@/lib/keys';
import { readLocal, writeLocal } from '@/lib/persist';
import { m } from '@/paraglide/messages.js';
import { type Range, Scrubber } from '../../unit/chronology/player/scrubber';
import { LANE_GRID } from './lane';

const HEIGHT_KEY = 'fs.split.playback.lanes';
/** The toolbar, the clock and one lane stay; the map keeps room for its pane. */
const LANES_MIN_PX = 140;
const MAP_MIN_PX = 240;

/** Space plays and pauses, unless someone is typing or a menu or dialog has the keys. */
function useSpace(onToggle: (() => void) | null) {
  const latest = useRef(onToggle);
  latest.current = onToggle;
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.repeat || !latest.current) return;
      if (!keysFree(e)) return;
      e.preventDefault();
      latest.current();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
}

export function LanesPanel({
  box,
  tools,
  view,
  nav,
  now,
  trips,
  playing,
  canPlay,
  onToggle,
  onSeek,
  onPick,
  children,
}: {
  /** The whole view, which the panel's height is dragged against. */
  box: React.RefObject<HTMLDivElement | null>;
  tools: ReactNode;
  view: Span;
  nav: Nav;
  now: number;
  /** When any of the units was driving, for the clock's own bar. */
  trips: Range[];
  playing: boolean;
  canPlay: boolean;
  onToggle: () => void;
  onSeek: (t: number) => void;
  /** Where a click or a drag on the clock's bar ended: once, not on every step of a scrub. */
  onPick: (t: number) => void;
  /** A lane per unit. */
  children: ReactNode;
}) {
  // The panel is as tall as somebody dragged it, kept per browser; until then five lanes.
  const [height, setHeight] = useState<number | null>(
    () => Number(readLocal(HEIGHT_KEY, '')) || null,
  );
  const bars = useRef<HTMLDivElement>(null);
  const dragging = useRef<(() => void) | null>(null);
  useEffect(() => () => dragging.current?.(), []);
  // A plain scroll still scrolls the lanes; the clock's bar is what the view spans.
  useWheelNav(bars, view, nav, { scale: '[role=slider]', plainScrolls: true });
  useSpace(canPlay ? onToggle : null);

  function resize(e: React.PointerEvent<HTMLButtonElement>) {
    const area = box.current?.getBoundingClientRect();
    if (!area || e.button !== 0) return;
    e.preventDefault();
    dragging.current?.();
    let last = height;
    const move = (ev: PointerEvent) => {
      const ceiling = Math.max(LANES_MIN_PX, area.height - MAP_MIN_PX);
      last = Math.round(Math.min(ceiling, Math.max(LANES_MIN_PX, area.bottom - ev.clientY)));
      setHeight(last);
    };
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      document.body.style.cursor = '';
      dragging.current = null;
    };
    const up = () => {
      stop();
      writeLocal(HEIGHT_KEY, last === null ? '' : String(last));
    };
    dragging.current = stop;
    document.body.style.cursor = 'row-resize';
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }

  return (
    <div
      className="flex shrink-0 flex-col gap-1.5 border-t border-border bg-card px-3 pb-3"
      style={height === null ? undefined : { height }}
    >
      <button
        type="button"
        aria-label={m.shell_tip_resize_pane()}
        title={m.shell_tip_drag_to_resize()}
        onPointerDown={resize}
        onDoubleClick={() => {
          setHeight(null);
          writeLocal(HEIGHT_KEY, '');
        }}
        className="group -mb-1 grid h-3 w-full shrink-0 cursor-row-resize place-items-center"
      >
        <span className="h-1 w-10 rounded-full bg-border transition-colors group-hover:bg-accent" />
      </button>
      <div className="flex flex-wrap items-center gap-2 pb-1">{tools}</div>
      {/* The clock's row scrolls with the lanes and sticks on top, so a scrollbar narrows both alike
          and the cursor stays one line down every bar. */}
      <div
        ref={bars}
        className={cn(
          'min-h-0 flex-1 overflow-y-auto',
          // The clock and five lanes until the panel is dragged; the rest scroll.
          height === null && 'max-h-[222px]',
        )}
      >
        {/* The clock's row only: a double click on a lane would also seek it. */}
        <div className={cn(LANE_GRID, 'sticky top-0 z-20 bg-card pb-1.5')}>
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="icon"
              aria-label={playing ? m.common_button_pause() : m.common_button_play()}
              title={playing ? m.common_button_pause() : m.common_button_play()}
              disabled={!canPlay}
              onClick={onToggle}
            >
              {playing ? (
                <Pause className="size-4 fill-current" />
              ) : (
                <Play className="size-4 translate-x-px fill-current" />
              )}
            </Button>
            <span className="tabular-nums truncate text-label text-muted-foreground">
              {dayShort(iso(now))} {clockExact(iso(now))}
            </span>
          </div>
          {/* biome-ignore lint/a11y/noStaticElementInteractions: a pointer shortcut; the sensor chart's 0 key does the same */}
          <div
            className="flex min-w-0"
            onDoubleClick={() => nav.onView(null)}
            onPointerUp={(e) => {
              const box = e.currentTarget.getBoundingClientRect();
              const f = Math.min(Math.max((e.clientX - box.left) / box.width, 0), 1);
              onPick(view.from + f * (view.to - view.from));
            }}
          >
            <Scrubber span={view} trips={trips} t={now} scope={null} onSeek={onSeek} />
          </div>
        </div>
        <div className="space-y-1.5">{children}</div>
      </div>
    </div>
  );
}
