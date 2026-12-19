// The docked pane's width over the map: dragged from its right edge, kept for every view it shows,
// and clamped between its default share of the map and half of it. Below the floating width it is
// left to PANE_WIDTH.

import {
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useLayoutEffect,
  useState,
} from 'react';
import { cn } from '@/lib/cn';
import { readLocal, writeLocal } from '@/lib/persist';
import { m } from '@/paraglide/messages.js';
import { FREE_FROM, MIN_W } from './geometry';

const KEY = 'monitoring.dock';
/** 3.75rem: the row's padding and the gaps between four panes beside each other. */
const GAPS_PX = 60;
/** One arrow-key press moves the docked edge this far. */
export const DOCK_STEP = 16;
const WIDTH_CLASS = '[&:not([data-folded]):not([data-full])]:w-[var(--dock)]!';
const HIDE_HANDLE = '[&:has([data-folded])>button]:hidden [&:has([data-full])>button]:hidden';

/** Today's PANE_WIDTH on a wide map: a quarter of four panes and their gaps, never under 17.5rem. */
export function dockDefault(rowWidth: number) {
  return Math.max(MIN_W, (rowWidth - GAPS_PX) / 4);
}

/** Keeps a dragged width between today's share and half the row. */
export function clampDock(width: number, rowWidth: number) {
  const least = dockDefault(rowWidth);
  const most = Math.max(least, rowWidth / 2);
  return Math.min(most, Math.max(least, width));
}

/** The width one arrow-key press asks for, still inside the range. */
export function stepDock(width: number, delta: number, rowWidth: number) {
  return clampDock(width + delta, rowWidth);
}

function storedWidth(): number | null {
  const raw = readLocal(KEY, '');
  const width = Number(raw);
  return raw !== '' && Number.isFinite(width) && width > 0 ? width : null;
}

export type Dock = {
  /** The width class for the pane, when someone has dragged it on a wide row. */
  className: string | undefined;
  /** The custom property the pane class reads. */
  style: CSSProperties | undefined;
  /** Whether the row is wide enough for panes to float and show their handles. */
  wide: boolean;
  /** The width it shows now, in pixels: the stored one, or the default. */
  value: number;
  min: number;
  max: number;
  start: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  keyDown: (event: ReactKeyboardEvent<HTMLButtonElement>) => void;
  reset: () => void;
};

export function useDock(row: RefObject<HTMLElement | null>): Dock {
  const [rowWidth, setRowWidth] = useState(0);
  const [stored, setStored] = useState<number | null>(storedWidth);

  // The row is replaced when the monitoring view changes, and another view may have moved this
  // width since.
  useLayoutEffect(() => {
    setStored(storedWidth());
    const el = row.current;
    if (!el) return;
    const read = () => setRowWidth(el.clientWidth);
    read();
    const watch = new ResizeObserver(read);
    watch.observe(el);
    return () => watch.disconnect();
  }, [row]);

  const wide = rowWidth >= FREE_FROM;
  const min = dockDefault(rowWidth);
  const max = Math.max(min, rowWidth / 2);
  // The width a drag starts from: the stored one, or today's default when none is stored.
  const current = clampDock(stored ?? min, rowWidth);
  const custom = wide && stored !== null ? current : null;

  function start(event: ReactPointerEvent<HTMLButtonElement>) {
    if (event.button !== 0 || !wide) return;
    event.preventDefault();
    event.stopPropagation();
    const target = event.currentTarget;
    const from = current;
    const { clientX, pointerId } = event;
    let last = from;
    target.setPointerCapture(pointerId);
    const move = (e: PointerEvent) => {
      last = clampDock(from + e.clientX - clientX, rowWidth);
      setStored(last);
    };
    const end = () => {
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', end);
      target.removeEventListener('pointercancel', end);
      if (last !== from) writeLocal(KEY, String(last));
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', end);
    target.addEventListener('pointercancel', end);
  }

  function keyDown(event: ReactKeyboardEvent<HTMLButtonElement>) {
    if (!wide) return;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      event.stopPropagation();
      const next = stepDock(current, event.key === 'ArrowLeft' ? -DOCK_STEP : DOCK_STEP, rowWidth);
      setStored(next);
      writeLocal(KEY, String(next));
    } else if (event.key === 'Home') {
      event.preventDefault();
      event.stopPropagation();
      reset();
    }
  }

  function reset() {
    setStored(null);
    writeLocal(KEY, '');
  }

  return {
    className: custom === null ? undefined : WIDTH_CLASS,
    style: custom === null ? undefined : ({ '--dock': `${custom}px` } as CSSProperties),
    wide,
    value: current,
    min,
    max,
    start,
    keyDown,
    reset,
  };
}

/**
 * The box a docked pane sits in: it carries the width and the resize handle, while the pane keeps
 * its own class and scrolls inside it.
 */
export function DockPane({
  dock,
  hidden = false,
  className,
  children,
}: {
  dock: Dock;
  hidden?: boolean;
  className?: string;
  children: (className: string | undefined) => ReactNode;
}) {
  return (
    <div
      className={cn(
        'relative flex max-h-full min-h-0 shrink-0 flex-col [&>section]:shrink!',
        HIDE_HANDLE,
        hidden && 'hidden',
        className,
      )}
      style={dock.style}
    >
      {children(dock.className)}
      {dock.wide ? (
        // biome-ignore lint/a11y/useSemanticElements: the focusable drag handle stays a button exposed as a separator
        <button
          type="button"
          role="separator"
          aria-orientation="vertical"
          aria-label={m.shell_tip_resize_pane()}
          title={m.shell_tip_drag_to_resize()}
          aria-valuemin={Math.round(dock.min)}
          aria-valuemax={Math.round(dock.max)}
          aria-valuenow={Math.round(dock.value)}
          tabIndex={0}
          onPointerDown={dock.start}
          onDoubleClick={dock.reset}
          onKeyDown={dock.keyDown}
          className="pointer-events-auto absolute inset-y-2 -right-1.5 w-1.5 cursor-ew-resize touch-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
        />
      ) : null}
    </div>
  );
}
