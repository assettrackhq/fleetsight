// The module rows under a unit's card, which show and in what order: one choice for every unit,
// kept in this browser. A hidden row keeps its place, so showing it again puts it back there.

import { moveTo } from '@/components/domain/arrange';
import { type Shown, shownCodec, usePersisted } from '@/lib/persist';

export const CARD_ROWS = ['info', 'timeline', 'video', 'commands'] as const;
export type CardRow = (typeof CARD_ROWS)[number];
export type Rows = Shown<CardRow>;

export const rowsCodec = shownCodec(CARD_ROWS);

export const useCardRows = () => usePersisted('fs.card.rows', '', rowsCodec);

/** The row `key` shown or hidden. */
export const showRow = (rows: Rows, key: CardRow, on: boolean) =>
  rows.map((r) => (r.key === key ? { ...r, on } : r));

/** The shown row `key` put at place `to` among the shown rows; the hidden ones stay put. */
export function placeRow(rows: Rows, key: CardRow, to: number) {
  const shown = rows.filter((r) => r.on);
  const target = shown[Math.min(Math.max(to, 0), shown.length - 1)];
  const from = rows.findIndex((r) => r.key === key);
  if (from < 0 || !target) return rows;
  return moveTo(rows, from, rows.indexOf(target));
}

/** The shown row `key` moved `by` places among the shown rows, held inside the list. */
export const shiftRow = (rows: Rows, key: CardRow, by: number) =>
  placeRow(rows, key, rows.filter((r) => r.on).findIndex((r) => r.key === key) + by);
