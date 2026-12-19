import { expect, it } from 'vitest';
import { fitBox, nextBox, snap } from './place';

it('puts a new window in the first free spot, row by row', () => {
  expect(nextBox([], 1000)).toEqual({ x: 0, y: 0, w: 480, h: 300 });
  const first = nextBox([], 1000);
  expect(nextBox([first], 1000)).toMatchObject({ x: 490, y: 0 });
  const second = nextBox([first], 1000);
  expect(nextBox([first, second], 1000)).toMatchObject({ x: 0, y: 310 });
  expect(nextBox([], 300)).toMatchObject({ x: 0, y: 0 });
});

it('snaps to ten pixels', () => {
  expect([3, 6, 14, 15].map(snap)).toEqual([0, 10, 10, 20]);
});

it('slides a window left to fit a narrowed wall without changing its stored place', () => {
  const box = { x: 490, y: 0, w: 480, h: 300 };
  expect(fitBox(box, 1000)).toBe(box);
  expect(fitBox(box, 600)).toEqual({ ...box, x: 120 });
  expect(fitBox(box, 400)).toEqual({ ...box, x: 0 });
  expect(box.x).toBe(490);
});
