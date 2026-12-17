// A card dragged between the board's lanes, or a chip between the places on a unit's card, with
// pointer events, so the thing itself follows the cursor rather than the browser's ghost image of
// it. Touch is left to scroll the board; a drag that takes touch needs `touch-action: none`.

import {
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from 'react';
import type { CardStatus } from '@/api';

export type Drag<T = CardStatus> = {
  id: string;
  from: T;
  /** The place under the cursor, or the last one it crossed when it is between them. */
  over: T;
  x: number;
  y: number;
  /** Where the card was taken hold of, from its corner, and its size: the overlay keeps both. */
  ox: number;
  oy: number;
  w: number;
  h: number;
};

/**
 * The overlay's place and size in its own pixels. The pointer and the rects are viewport pixels,
 * which the root's zoom (the text size) would otherwise scale a second time, off the cursor.
 */
export function ghostStyle(drag: Drag<unknown>, after = ''): CSSProperties {
  const z = Number.parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
  const x = (drag.x - drag.ox) / z;
  const y = (drag.y - drag.oy) / z;
  return { width: drag.w / z, height: drag.h / z, transform: `translate(${x}px, ${y}px)${after}` };
}

/** Less movement than this is a click: the card opens. */
const SLOP = 5;

/** The click a pointer-up after a drag sends would open the card it was dropped from. */
function swallowClick() {
  const eat = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };
  window.addEventListener('click', eat, { capture: true, once: true });
  setTimeout(() => window.removeEventListener('click', eat, true), 0);
}

/** A card between the board's lanes: the lane is the one the cursor is across. */
export function useCardDrag(
  board: RefObject<HTMLElement | null>,
  drop: (id: string, to: CardStatus) => void,
) {
  return useDrag<CardStatus>((x) => {
    for (const lane of board.current?.querySelectorAll<HTMLElement>('[data-lane]') ?? []) {
      const r = lane.getBoundingClientRect();
      if (x >= r.left && x <= r.right) return lane.dataset.lane as CardStatus;
    }
    return null;
  }, drop);
}

export function useDrag<T>(
  /** The place at a point, or null between places. */
  at: (x: number, y: number) => T | null,
  drop: (id: string, to: T) => void,
  touch = false,
) {
  const [drag, setDrag] = useState<Drag<T> | null>(null);
  const stop = useRef<(() => void) | null>(null);
  const atNow = useRef(at);
  atNow.current = at;
  const dropNow = useRef(drop);
  dropNow.current = drop;
  useEffect(() => () => stop.current?.(), []);

  function start(e: ReactPointerEvent<HTMLElement>, id: string, from: T) {
    if (e.button !== 0 || (e.pointerType === 'touch' && !touch)) return;
    const card = e.currentTarget;
    const sx = e.clientX;
    const sy = e.clientY;
    let live: Drag<T> | null = null;
    let cancelled = false;

    const end = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('keydown', key, true);
      document.body.style.cursor = '';
      stop.current = null;
    };
    function move(ev: PointerEvent) {
      if (cancelled) return;
      if (!live) {
        if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < SLOP) return;
        const r = card.getBoundingClientRect();
        live = {
          id,
          from,
          over: from,
          x: sx,
          y: sy,
          ox: sx - r.left,
          oy: sy - r.top,
          w: r.width,
          h: r.height,
        };
        document.body.style.cursor = 'grabbing';
        window.getSelection()?.removeAllRanges();
      }
      live = {
        ...live,
        x: ev.clientX,
        y: ev.clientY,
        over: atNow.current(ev.clientX, ev.clientY) ?? live.over,
      };
      setDrag(live);
    }
    function up() {
      end();
      if (live || cancelled) swallowClick();
      if (!live) return;
      setDrag(null);
      if (live.over !== from) dropNow.current(id, live.over);
    }
    function cancel() {
      end();
      setDrag(null);
    }
    // Escape puts the card back but keeps listening, so the release that follows opens nothing.
    function key(ev: KeyboardEvent) {
      if (ev.key !== 'Escape' || !live) return;
      ev.preventDefault();
      ev.stopPropagation();
      cancelled = true;
      live = null;
      document.body.style.cursor = '';
      setDrag(null);
    }

    stop.current?.();
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', key, true);
    stop.current = end;
  }

  return { drag, start };
}
