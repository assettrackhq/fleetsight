// Where a view's cards go: the dashboards' grid, twelve columns of rows of a fixed height, as many
// rows as the cards need. A card keeps the spot it was put in and the size it was given, so a view
// looks the same on every screen and scrolls when it is long; empty rows a person left stay empty.

import { CARD_MOST_ROWS, GRID_COLUMNS } from '@fleetsight-core/contract';
import { ROW_HEIGHT } from '@/domain/dashboards';

export const COLS = GRID_COLUMNS;
export const ROW = ROW_HEIGHT;

const cells = (n: number, most: number) => Math.min(Math.max(Math.round(n) || 1, 1), most);
export const snapW = (w: number) => cells(w, COLS);
export const snapH = (h: number) => cells(h, CARD_MOST_ROWS);

export type Spot = { x: number; y: number; w: number; h: number };

type Laid = { key: string; w: number; h: number; x?: number; y?: number };

const meets = (a: Spot, b: Spot) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const hasSpot = (c: Laid) => Number.isInteger(c.x) && Number.isInteger(c.y);

/**
 * Each card's spot, in the order given. A card with a spot keeps it, inside the twelve columns; one
 * that would cover a card settled before it goes down its column to the first free rows. A card
 * without a spot, stored before cards had one, takes the first spot it fits in reading order around
 * the rest. `first` settles before every other: the card just moved, resized or drawn stays where it
 * was put and the cards it lands on make way below it.
 */
export function flow<T extends Laid>(cards: T[], first?: string | null): (T & { layout: Spot })[] {
  const taken: Spot[] = [];
  const spots: Spot[] = [];
  const settle = (i: number, s: Spot) => {
    taken.push(s);
    spots[i] = s;
  };
  const sizes = cards.map((c) => ({ w: snapW(c.w), h: snapH(c.h) }));
  const placedFirst = cards
    .map((_, i) => i)
    .filter((i) => hasSpot(cards[i] as T))
    .sort((i, j) => {
      const a = cards[i] as T;
      const b = cards[j] as T;
      return (b.key === first ? 1 : 0) - (a.key === first ? 1 : 0) || (a.y ?? 0) - (b.y ?? 0);
    });
  for (const i of placedFirst) {
    const { w, h } = sizes[i] as Spot;
    const card = cards[i] as T;
    const s = {
      x: Math.min(Math.max(card.x ?? 0, 0), COLS - w),
      y: Math.max(card.y ?? 0, 0),
      w,
      h,
    };
    while (taken.some((t) => meets(t, s))) s.y += 1;
    settle(i, s);
  }
  cards.forEach((card, i) => {
    if (hasSpot(card)) return;
    const { w, h } = sizes[i] as Spot;
    // A spot always turns up: past the last row every cell is free.
    for (let y = 0; spots[i] === undefined; y += 1)
      for (let x = 0; x + w <= COLS && spots[i] === undefined; x += 1)
        if (!taken.some((t) => meets(t, { x, y, w, h }))) settle(i, { x, y, w, h });
  });
  return cards.map((card, i) => ({ ...card, layout: spots[i] as Spot }));
}

/** The cards with the spots flow() gives them written on, in reading order: what a view keeps. */
export function pin<T extends Laid>(cards: T[], first?: string | null): T[] {
  return flow(cards, first)
    .sort((a, b) => a.layout.y - b.layout.y || a.layout.x - b.layout.x)
    .map(({ layout, ...card }) => ({ ...(card as unknown as T), ...layout }));
}

/** Whether a spot is inside the grid and clear of every card. */
export const fits = (cards: Laid[], spot: Spot) =>
  spot.x >= 0 && spot.x + spot.w <= COLS && flow(cards).every((c) => !meets(c.layout, spot));

/** How many rows the placed cards use. */
export function rowsOf(spots: Spot[]): number {
  return Math.max(0, ...spots.map((s) => s.y + s.h));
}

/** Where a spot sits in CSS. */
export const placed = (s: Spot) => ({
  gridColumn: `${s.x + 1} / span ${s.w}`,
  gridRow: `${s.y + 1} / span ${s.h}`,
});
