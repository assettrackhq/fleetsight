import { expect, it } from 'vitest';
import { onWallOf } from './wall';

const window = { x: 0, y: 0, w: 480, h: 300 };

it('leaves out only the window of a unit known to have no camera', () => {
  const boxes = { v1: window, v3: window };
  const v1 = { id: 'v1', cameraChannels: 2 };
  expect(onWallOf(boxes, [v1, { id: 'v3', cameraChannels: null }])).toEqual(['v1']);
  expect(onWallOf(boxes, [v1, { id: 'v3', cameraChannels: 2 }])).toEqual(['v1', 'v3']);
  expect(onWallOf(boxes, [v1])).toEqual(['v1', 'v3']);
  expect(onWallOf(boxes, null)).toEqual(['v1', 'v3']);
});
