import { describe, expect, it } from 'vitest';
import { configOf } from './data';
import {
  type Cell,
  drawAt,
  drawTo,
  movedSpot,
  needsTrips,
  resizedSpot,
  spanOf,
} from './grid-logic';

describe('drawing cells', () => {
  it('spans a drag and gives a click its default size', () => {
    expect(spanOf({ x: 2, y: 2 }, { x: 5, y: 4 })).toEqual({ x: 2, y: 2, w: 4, h: 3 });
    expect(spanOf({ x: 11, y: 1 }, { x: 11, y: 1 })).toEqual({ x: 9, y: 1, w: 3, h: 2 });
  });

  it('keeps the latest target across a pointer move and release', () => {
    const from: Cell = { x: 2, y: 2 };
    const draft = drawAt(from);
    const moved = drawTo(draft, { x: 6, y: 4 });
    expect(moved).toEqual({ from, to: { x: 6, y: 4 } });
    expect(drawTo(moved, { x: 6, y: 4 })).toBe(moved);
    expect(drawTo(null, { x: 1, y: 1 })).toBeNull();
  });
});

describe('keyboard arrangement', () => {
  const spot = { x: 3, y: 2, w: 4, h: 3 };

  it('moves a card a cell at a time inside the grid', () => {
    expect(movedSpot(spot, 'ArrowRight')).toEqual({ ...spot, x: 4 });
    expect(movedSpot({ ...spot, x: 8 }, 'ArrowRight').x).toBe(8);
    expect(movedSpot(spot, 'ArrowUp')).toEqual({ ...spot, y: 1 });
    expect(movedSpot({ ...spot, y: 0 }, 'ArrowUp').y).toBe(0);
  });

  it('resizes from the chosen edge and keeps the opposite edge put', () => {
    expect(resizedSpot(spot, 'ArrowRight', { x: 1, y: 0 })).toEqual({ ...spot, w: 5 });
    expect(resizedSpot(spot, 'ArrowLeft', { x: -1, y: 0 })).toEqual({ ...spot, x: 2, w: 5 });
    expect(resizedSpot({ ...spot, x: 0 }, 'ArrowLeft', { x: -1, y: 0 })).toEqual({
      ...spot,
      x: 0,
    });
    expect(resizedSpot(spot, 'ArrowDown', { x: 0, y: 1 })).toEqual({ ...spot, h: 4 });
    expect(resizedSpot(spot, 'ArrowUp', { x: 0, y: -1 })).toEqual({ ...spot, y: 1, h: 4 });
    expect(resizedSpot(spot, 'ArrowUp', { x: 0, y: 1 })).toEqual({ ...spot, h: 2 });
    expect(resizedSpot(spot, 'ArrowLeft', { x: 1, y: 0 })).toEqual({ ...spot, w: 3 });
  });
});

describe('trips loading', () => {
  it('asks for trips only for a unit events chronology, not charts or other cards', () => {
    expect(needsTrips([{ config: configOf('events', { show: 'list' }) }])).toBe(true);
    expect(needsTrips([{ config: configOf('events', { show: 'table' }) }])).toBe(true);
    expect(needsTrips([{ config: configOf('events', { show: 'number' }) }])).toBe(false);
    expect(needsTrips([{ config: configOf('info') }])).toBe(false);
  });
});
