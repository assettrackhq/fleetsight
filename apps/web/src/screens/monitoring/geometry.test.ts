import { expect, it } from 'vitest';
import { PANE_GAP as GAP } from '@/components/ui/full';
import { fits, MIN_H, MIN_W, placed, shape } from './geometry';

const area = { width: 1000, height: 700, dock: 300 };

it('opens beside the docked pane at full height', () => {
  expect(placed(area)).toEqual({ x: 312, y: GAP, w: 352.5, h: 700 - 2 * GAP });
  expect(placed({ ...area, dock: 0 }).x).toBe(GAP);
});

it('moves by its head without leaving the map', () => {
  const r = { x: 312, y: 12, w: 350, h: 400 };
  expect(shape(r, '', 1000, 1000, area)).toEqual({
    x: 1000 - GAP - 350,
    y: 700 - GAP - 400,
    w: 350,
    h: 400,
  });
  expect(shape(r, '', -1000, -1000, area)).toMatchObject({ x: GAP, y: GAP });
});

it('sizes from an edge or a corner, between the smallest size and the map', () => {
  const r = { x: 312, y: 100, w: 350, h: 400 };
  expect(shape(r, 'se', 50, 30, area)).toEqual({ x: 312, y: 100, w: 400, h: 430 });
  expect(shape(r, 'w', 1000, 0, area)).toEqual({ x: 312 + 350 - MIN_W, y: 100, w: MIN_W, h: 400 });
  expect(shape(r, 'n', 0, -1000, area)).toEqual({ x: 312, y: GAP, w: 350, h: 488 });
  expect(shape(r, 'e', 0, 0, { ...area, width: 600 }).w).toBe(600 - GAP - 312);
  expect(shape(r, 's', 0, -1000, area).h).toBe(MIN_H);
});

it('no longer fits once the map is smaller than the window', () => {
  const r = { x: 312, y: 12, w: 350, h: 676 };
  expect(fits(r, area)).toBe(true);
  expect(fits(r, { ...area, height: 600 })).toBe(false);
});
