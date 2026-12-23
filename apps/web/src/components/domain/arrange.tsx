// Arranging the General grid by hand: a card moves by its title row and resizes by its edges,
// snapped to the grid's tracks. Cards that keep a place (x and y) are dropped where the pointer
// leaves them; cards that only keep an order trade places instead. Only a mouse or pen on the wide
// twelve-column grid arranges it; narrow or by touch, the cards keep their order.

import { GRID_COLUMNS } from '@routly/contract/plain';
import { type PointerEvent, type RefObject, useRef, useState } from 'react';
import { ROW_HEIGHT } from '@/domain/dashboards';
import { cn } from '@/lib/cn';

type Placed = { key: string; w: number; h: number; x?: number; y?: number };
/** Which way an edge grows the card: -1 from the left or top, 1 from the right or bottom. */
export type Axis = { x: -1 | 0 | 1; y: -1 | 0 | 1 };
type Box = { left: number; top: number; right: number; bottom: number };
type Drag<T> =
  | {
      kind: 'move';
      key: string;
      passed: string | null;
      x: number;
      y: number;
      one: T;
      track: number;
    }
  | { kind: 'size'; key: string; axis: Axis; x: number; y: number; one: T; track: number };

/** How many tracks a span of `span` becomes when its far edge moves `by` pixels. */
export const snap = (span: number, by: number, track: number, gap: number) =>
  Math.round((span * (track + gap) + by) / (track + gap));

/** The index of the box the point is in, or -1 over a gap. */
export const under = (boxes: Box[], x: number, y: number) =>
  boxes.findIndex((b) => x >= b.left && x < b.right && y >= b.top && y < b.bottom);

/** The column a card moved `by` tracks lands in, kept wholly on the grid. */
export function moved(x: number, by: number, w: number, columns: number) {
  return Math.min(Math.max(0, x + by), columns - w);
}

/** The width a placed card's side drag gives it, stopping at the grid's far edge. */
export function grown(
  x: number | undefined,
  axis: -1 | 0 | 1,
  w: number,
  was: number,
  columns: number,
) {
  if (axis === 0 || x === undefined) return w;
  return Math.min(w, axis < 0 ? x + was : columns - x);
}

/** The list with the item at `from` taken out and put back at `to`. */
export function moveTo<T>(list: T[], from: number, to: number): T[] {
  const next = [...list];
  const [one] = next.splice(from, 1);
  if (one !== undefined) next.splice(to, 0, one);
  return next;
}

export function useArrange<T extends Placed>(
  layout: T[],
  /** The arrangement after a drag, and the card the drag moved or resized. */
  save: (next: T[], key: string) => void,
  clamp: (one: T, w: number, h: number) => T,
  grid: RefObject<HTMLDivElement | null>,
  /** How many columns the grid has when cards may be arranged on it. */
  columns: number = GRID_COLUMNS,
) {
  const [draft, setDraft] = useState<T[] | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const drag = useRef<Drag<T> | null>(null);
  // pointerup can arrive before the last pointermove's render, so the latest draft lives here too.
  const latest = useRef<T[] | null>(null);
  const rendered = useRef<T[]>([]);
  const put = (next: T[] | null) => {
    latest.current = next;
    setDraft(next);
  };

  /** A column's width in pixels, or null while the cards stack rather than sit in columns. */
  const track = () => {
    const cols = grid.current ? getComputedStyle(grid.current).gridTemplateColumns.split(' ') : [];
    return cols.length === columns ? Number.parseFloat(cols[0] ?? '') : null;
  };
  /** A row's height in pixels: the grid's own, which a fitted view sets for the screen. */
  const rowTrack = () => {
    if (!grid.current) return ROW_HEIGHT;
    const style = getComputedStyle(grid.current);
    // Rows of their own heights (a short strip beside full rows) snap by their mean.
    const rows = style.gridTemplateRows
      .split(' ')
      .map(Number.parseFloat)
      .filter((n) => n > 0);
    if (rows.length > 1) return rows.reduce((a, b) => a + b, 0) / rows.length;
    return Number.parseFloat(style.gridAutoRows) || ROW_HEIGHT;
  };
  /** The grid's own gap between columns or rows, in pixels. */
  const gap = (axis: 'columnGap' | 'rowGap') =>
    grid.current ? Number.parseFloat(getComputedStyle(grid.current)[axis]) || 0 : 0;
  const start = (e: PointerEvent<HTMLElement>, next: Drag<T>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = next;
    setActive(next.key);
    put(layout);
  };
  const usable = (e: PointerEvent<HTMLElement>) =>
    e.button === 0 && e.pointerType !== 'touch' && track() !== null;

  const onPointerMove = (e: PointerEvent<HTMLElement>) => {
    const d = drag.current;
    const list = latest.current;
    if (!d || !list) return;
    const { x, y } = d.one;
    if (d.kind === 'size') {
      let w = d.axis.x
        ? snap(d.one.w, d.axis.x * (e.clientX - d.x), d.track, gap('columnGap'))
        : d.one.w;
      let h = d.axis.y
        ? snap(d.one.h, d.axis.y * (e.clientY - d.y), rowTrack(), gap('rowGap'))
        : d.one.h;
      // A placed card grown from its left or top edge keeps its far edge, and either side stops at the grid's.
      if (d.axis.x && x !== undefined) w = grown(x, d.axis.x, w, d.one.w, columns);
      if (d.axis.y < 0 && y !== undefined) h = Math.min(h, y + d.one.h);
      put(
        list.map((one) => {
          if (one.key !== d.key) return one;
          const next = clamp(one, w, h);
          return {
            ...next,
            ...(d.axis.x < 0 && x !== undefined ? { x: x + d.one.w - next.w } : {}),
            ...(d.axis.y < 0 && y !== undefined ? { y: y + d.one.h - next.h } : {}),
          };
        }),
      );
      return;
    }
    if (x !== undefined && y !== undefined) {
      const to = {
        x: moved(x, snap(0, e.clientX - d.x, d.track, gap('columnGap')), d.one.w, columns),
        y: Math.max(0, y + snap(0, e.clientY - d.y, rowTrack(), gap('rowGap'))),
      };
      put(list.map((one) => (one.key === d.key ? { ...one, ...to } : one)));
      return;
    }
    // The grid's children are the cards, in list order.
    const boxes = [...(grid.current?.children ?? [])].map((el) => el.getBoundingClientRect());
    const over = under(boxes, e.clientX, e.clientY);
    // The boxes are the last render's cards, which a move not yet drawn may have reordered since.
    const key = rendered.current[over]?.key;
    const target = list.findIndex((one) => one.key === key);
    if (key === d.key) d.passed = null;
    // Once a card has been passed, the pointer may still be over it where it reflowed to; going
    // back over it only counts after the pointer has been home, or the two would trade forever.
    if (!key || key === d.key || key === d.passed) return;
    d.passed = key;
    put(
      moveTo(
        list,
        list.findIndex((one) => one.key === d.key),
        target,
      ),
    );
  };
  const end = () => {
    const next = latest.current;
    const key = drag.current?.key;
    if (next && key && JSON.stringify(next) !== JSON.stringify(layout)) save(next, key);
    drag.current = null;
    setActive(null);
    put(null);
  };
  const cancel = () => {
    drag.current = null;
    setActive(null);
    put(null);
  };
  const follow = { onPointerMove, onPointerUp: end, onPointerCancel: cancel };

  rendered.current = draft ?? layout;
  return {
    shown: draft ?? layout,
    active,
    /** What a card's title row needs to carry the card. */
    grip: (key: string) => ({
      ...follow,
      onPointerDown: (e: PointerEvent<HTMLElement>) => {
        const one = layout.find((o) => o.key === key);
        const width = track();
        if ((e.target as Element).closest('button') || !one || width === null || !usable(e)) return;
        start(e, {
          kind: 'move',
          key,
          passed: null,
          x: e.clientX,
          y: e.clientY,
          one,
          track: width,
        });
      },
    }),
    /** What one of a card's edges needs to resize it. */
    edge: (one: T, axis: Axis) => ({
      ...follow,
      onPointerDown: (e: PointerEvent<HTMLElement>) => {
        const width = track();
        if (width === null || !usable(e)) return;
        start(e, {
          kind: 'size',
          key: one.key,
          axis,
          x: e.clientX,
          y: e.clientY,
          one,
          track: width,
        });
      },
    }),
  };
}

const SIDES: { axis: Axis; className: string }[] = [
  { axis: { x: 1, y: 0 }, className: '-right-1.5 top-3 bottom-3 w-3 cursor-ew-resize' },
  { axis: { x: -1, y: 0 }, className: '-left-1.5 top-3 bottom-3 w-3 cursor-ew-resize' },
  { axis: { x: 0, y: 1 }, className: '-bottom-1.5 left-3 right-3 h-3 cursor-ns-resize' },
  { axis: { x: 0, y: -1 }, className: '-top-1.5 left-3 right-3 h-3 cursor-ns-resize' },
  { axis: { x: 1, y: 1 }, className: '-right-1.5 -bottom-1.5 size-4 cursor-nwse-resize' },
  { axis: { x: -1, y: -1 }, className: '-left-1.5 -top-1.5 size-4 cursor-nwse-resize' },
  { axis: { x: 1, y: -1 }, className: '-right-1.5 -top-1.5 size-4 cursor-nesw-resize' },
  { axis: { x: -1, y: 1 }, className: '-left-1.5 -bottom-1.5 size-4 cursor-nesw-resize' },
];

/** Every edge and corner of a card, shown on the wide grid to a mouse. */
export function Edges({ bind }: { bind: (axis: Axis) => object }) {
  return (
    <>
      {SIDES.map(({ axis, className }) => (
        <div
          key={`${axis.x}${axis.y}`}
          {...bind(axis)}
          className={cn('absolute hidden @2xl:block pointer-coarse:hidden', className)}
        />
      ))}
    </>
  );
}
