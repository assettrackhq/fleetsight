import { describe, expect, it } from 'vitest';
import { fits, flow, pin, rowsOf } from './layout';

let n = 0;
const card = (w: number, h = 2, at?: { x: number; y: number }) => ({ key: `c${n++}`, w, h, ...at });
const spots = (cards: ReturnType<typeof card>[], first?: string) =>
  flow(cards, first).map((c) => c.layout);

describe('flow', () => {
  it('places cards without a spot in reading order and keeps their sizes', () => {
    expect(spots([card(6), card(3), card(6)])).toEqual([
      { x: 0, y: 0, w: 6, h: 2 },
      { x: 6, y: 0, w: 3, h: 2 },
      { x: 0, y: 2, w: 6, h: 2 },
    ]);
  });

  it('sits small cards beside a tall one', () => {
    expect(spots([card(6, 4), card(6), card(6)])).toEqual([
      { x: 0, y: 0, w: 6, h: 4 },
      { x: 6, y: 0, w: 6, h: 2 },
      { x: 6, y: 2, w: 6, h: 2 },
    ]);
  });

  it('keeps sizes within the twelve columns', () => {
    expect(spots([card(20, 0)])).toEqual([{ x: 0, y: 0, w: 12, h: 1 }]);
  });

  it('has room for any number of cards', () => {
    const many = Array.from({ length: 40 }, () => card(3));
    expect(rowsOf(spots(many))).toBe(20);
  });

  it('keeps a placed card exactly where it is, empty rows above it included', () => {
    expect(spots([card(4, 2, { x: 5, y: 7 })])).toEqual([{ x: 5, y: 7, w: 4, h: 2 }]);
  });

  it('fits cards without a spot around the placed ones', () => {
    expect(spots([card(6), card(6, 2, { x: 0, y: 0 }), card(12)])).toEqual([
      { x: 6, y: 0, w: 6, h: 2 },
      { x: 0, y: 0, w: 6, h: 2 },
      { x: 0, y: 2, w: 12, h: 2 },
    ]);
  });

  it('pulls a card that runs past the last column back inside', () => {
    expect(spots([card(4, 2, { x: 10, y: 1 })])).toEqual([{ x: 8, y: 1, w: 4, h: 2 }]);
    expect(spots([card(4, 2, { x: -3, y: -1 })])).toEqual([{ x: 0, y: 0, w: 4, h: 2 }]);
  });

  it('pushes the later of two overlapping cards down its column', () => {
    expect(spots([card(6, 3, { x: 0, y: 0 }), card(6, 2, { x: 3, y: 1 })])).toEqual([
      { x: 0, y: 0, w: 6, h: 3 },
      { x: 3, y: 3, w: 6, h: 2 },
    ]);
  });

  it('keeps the card just put down and moves the ones under it', () => {
    const below = card(6, 2, { x: 0, y: 2 });
    const under = card(6, 2, { x: 0, y: 4 });
    const moved = card(6, 3, { x: 0, y: 1 });
    expect(spots([below, under, moved], moved.key)).toEqual([
      { x: 0, y: 4, w: 6, h: 2 },
      { x: 0, y: 6, w: 6, h: 2 },
      { x: 0, y: 1, w: 6, h: 3 },
    ]);
  });
});

describe('pin', () => {
  it('writes every spot on its card, in reading order', () => {
    const a = card(6, 2, { x: 6, y: 4 });
    const b = card(3);
    expect(pin([a, b]).map(({ key, x, y }) => ({ key, x, y }))).toEqual([
      { key: b.key, x: 0, y: 0 },
      { key: a.key, x: 6, y: 4 },
    ]);
  });
});

describe('fits', () => {
  it('says whether a spot is inside the grid and free', () => {
    const cards = [card(6, 2, { x: 0, y: 0 })];
    expect(fits(cards, { x: 6, y: 0, w: 6, h: 2 })).toBe(true);
    expect(fits(cards, { x: 5, y: 0, w: 6, h: 2 })).toBe(false);
    expect(fits(cards, { x: 8, y: 0, w: 6, h: 2 })).toBe(false);
  });

  it('refuses a spot above or beside the grid, or one with no size', () => {
    const cards = [{ key: 'a', w: 6, h: 2, x: 0, y: 0 }];
    expect(fits(cards, { x: 0, y: -1, w: 3, h: 2 })).toBe(false);
    expect(fits(cards, { x: -1, y: 0, w: 3, h: 2 })).toBe(false);
    expect(fits(cards, { x: 0, y: 0, w: 0, h: 2 })).toBe(false);
    expect(fits(cards, { x: 0, y: 0, w: 3, h: 0 })).toBe(false);
    expect(fits(cards, { x: 6, y: 0, w: 6, h: 2 })).toBe(true);
  });
});
