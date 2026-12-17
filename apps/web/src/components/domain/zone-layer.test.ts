import { expect, it } from 'vitest';
import type { ZoneShape } from '@/api';
import { tagPlacement } from './zone-layer';

const ring = (lat: number, lon: number, size: number) => [
  { lat, lon },
  { lat, lon: lon + size },
  { lat: lat + size, lon: lon + size },
  { lat: lat + size, lon },
];

it('anchors a polygon tag and its visibility box on the largest part alone', () => {
  const shape: ZoneShape = {
    kind: 'polygon',
    parts: [
      { points: ring(-10, -100, 1), holes: [] },
      { points: ring(60, 10, 2), holes: [] },
    ],
  };
  expect(tagPlacement(shape)).toEqual({
    at: [11, 60],
    box: [
      [10, 60],
      [12, 62],
    ],
  });
});
