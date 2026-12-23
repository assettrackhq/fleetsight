// Pure grid arrangement helpers: drawing spans, keyboard moves and resizes, and which cards need trips.

import { CARD_MOST_ROWS } from '@routly/contract/plain';
import type { Axis } from '@/components/domain/arrange';
import { charted } from './data/custom-panel';
import { COLS, type Spot } from './layout';
import type { Card } from './views';

export type Cell = { x: number; y: number };
export type Draw = { from: Cell; to: Cell };

/** A click on an empty cell, rather than a drag, starts a card this big there. */
const CLICKED = { w: 3, h: 2 };

const clamp = (n: number, low: number, high: number) => Math.min(Math.max(n, low), high);

/** The rectangle two cells span, corners included. */
export const spanOf = (a: Cell, b: Cell): Spot => {
  if (a.x === b.x && a.y === b.y) return { x: Math.min(a.x, COLS - CLICKED.w), y: a.y, ...CLICKED };
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.abs(a.x - b.x) + 1, h: Math.abs(a.y - b.y) + 1 };
};

export const drawAt = (cell: Cell): Draw => ({ from: cell, to: cell });

export const drawTo = (draft: Draw | null, cell: Cell): Draw | null => {
  if (!draft) return null;
  if (cell.x === draft.to.x && cell.y === draft.to.y) return draft;
  return { ...draft, to: cell };
};

export type ArrowKey = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown';

export const arrowOf = (key: string): ArrowKey | null =>
  key === 'ArrowLeft' || key === 'ArrowRight' || key === 'ArrowUp' || key === 'ArrowDown'
    ? key
    : null;

export const movedSpot = (spot: Spot, key: ArrowKey, floor = Infinity): Spot => {
  const dx = key === 'ArrowLeft' ? -1 : key === 'ArrowRight' ? 1 : 0;
  const dy = key === 'ArrowUp' ? -1 : key === 'ArrowDown' ? 1 : 0;
  return {
    ...spot,
    x: clamp(spot.x + dx, 0, COLS - spot.w),
    y: clamp(spot.y + dy, 0, Math.max(spot.y, floor)),
  };
};

export const resizedSpot = (spot: Spot, key: ArrowKey, axis: Axis): Spot => {
  let { x, y, w, h } = spot;
  if (axis.x !== 0) {
    const step = (key === 'ArrowRight' ? 1 : key === 'ArrowLeft' ? -1 : 0) * axis.x;
    if (step !== 0) {
      if (axis.x > 0) w = clamp(w + step, 1, COLS - x);
      else {
        const next = clamp(w + step, 1, x + w);
        x += w - next;
        w = next;
      }
    }
  }
  if (axis.y !== 0) {
    const step = (key === 'ArrowDown' ? 1 : key === 'ArrowUp' ? -1 : 0) * axis.y;
    if (step !== 0) {
      if (axis.y > 0) h = clamp(h + step, 1, CARD_MOST_ROWS);
      else {
        const next = clamp(h + step, 1, y + h);
        y += h - next;
        h = next;
      }
    }
  }
  return { x, y, w, h };
};

export const sameSpot = (a: Spot, b: Spot) =>
  a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

/** The trips query is only needed by a unit's non-charted events chronology; charts ask the report engine. */
export const needsTrips = (cards: Pick<Card, 'config'>[]) =>
  cards.some((card) => card.config.data === 'events' && !charted(card.config.show));
