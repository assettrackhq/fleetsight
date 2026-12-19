// Where the detail window sits over the map, in pixels of the panes' row, and how a drag on its
// head or one of its edges changes that. Kept apart from the component so it can be tested.

import { PANE_GAP } from '@/components/ui/full';

/** Under 40rem of map a pane already takes the whole width: there is nowhere to move it. */
export const FREE_FROM = 640;

/** 17.5rem, the narrowest pane anywhere. */
export const MIN_W = 280;
export const MIN_H = 240;

export type Rect = { x: number; y: number; w: number; h: number };
/** The row's size, and how far the docked navigation pane reaches into it. */
export type Area = { width: number; height: number; dock: number };
/** Which edges a gesture moves: '' is the head, which moves the whole window. */
export type Edge = '' | 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

/** Beside the navigation pane at full height, as wide as WIDE_PANE_WIDTH makes a docked one unless
 * a width is asked for. */
export function placed(area: Area, width?: number): Rect {
  const w = Math.min(
    Math.max(MIN_W, width ?? ((area.width - 60) * 3) / 8),
    area.width - 2 * PANE_GAP,
  );
  const x = clamp(area.dock ? area.dock + PANE_GAP : PANE_GAP, PANE_GAP, area.width - PANE_GAP - w);
  return { x, y: PANE_GAP, w, h: Math.max(MIN_H, area.height - 2 * PANE_GAP) };
}

export function fits(r: Rect, area: Area): boolean {
  return (
    r.x >= PANE_GAP &&
    r.y >= PANE_GAP &&
    r.w >= MIN_W &&
    r.h >= MIN_H &&
    r.x + r.w <= area.width - PANE_GAP &&
    r.y + r.h <= area.height - PANE_GAP
  );
}

/** The window after the pointer moved by dx, dy from where the gesture began, kept on the map. */
export function shape(r: Rect, edge: Edge, dx: number, dy: number, area: Area): Rect {
  const right = area.width - PANE_GAP;
  const bottom = area.height - PANE_GAP;
  if (edge === '')
    return {
      ...r,
      x: clamp(r.x + dx, PANE_GAP, right - r.w),
      y: clamp(r.y + dy, PANE_GAP, bottom - r.h),
    };
  let { x, y, w, h } = r;
  if (edge.includes('e')) w = clamp(w + dx, MIN_W, right - x);
  if (edge.includes('s')) h = clamp(h + dy, MIN_H, bottom - y);
  if (edge.includes('w')) {
    const next = clamp(w - dx, MIN_W, x + w - PANE_GAP);
    x += w - next;
    w = next;
  }
  if (edge.includes('n')) {
    const next = clamp(h - dy, MIN_H, y + h - PANE_GAP);
    y += h - next;
    h = next;
  }
  return { x, y, w, h };
}
