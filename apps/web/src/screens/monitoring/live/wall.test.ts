import { expect, it } from 'vitest';
import { onWallOf } from './wall';

const window = { x: 0, y: 0, w: 480, h: 300 };

it('counts only the windows of units still offered here, and keeps the others for later', () => {
  const boxes = { v1: window, v3: window };
  expect(onWallOf(boxes, [{ id: 'v1' }])).toEqual(['v1']);
  expect(onWallOf(boxes, [{ id: 'v1' }, { id: 'v3' }])).toEqual(['v1', 'v3']);
  expect(onWallOf(boxes, null)).toEqual([]);
});
