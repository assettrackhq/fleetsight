import { describe, expect, it } from 'vitest';
import { moveTo, snap, under } from './arrange';

describe('snap', () => {
  it('turns a pixel drag into whole tracks, rounding at half a track', () => {
    // A 60px track and a 12px gap: each track further is 72px.
    expect(snap(4, 0, 60, 12)).toBe(4);
    expect(snap(4, 35, 60, 12)).toBe(4);
    expect(snap(4, 37, 60, 12)).toBe(5);
    expect(snap(4, 144, 60, 12)).toBe(6);
    expect(snap(4, -150, 60, 12)).toBe(2);
  });
});

describe('under', () => {
  const boxes = [
    { left: 0, top: 0, right: 100, bottom: 50 },
    { left: 112, top: 0, right: 200, bottom: 50 },
  ];
  it('finds the box under the point, and none over a gap', () => {
    expect(under(boxes, 10, 10)).toBe(0);
    expect(under(boxes, 150, 49)).toBe(1);
    expect(under(boxes, 105, 10)).toBe(-1);
  });
});

describe('moveTo', () => {
  it('takes an item out and puts it back at the new place', () => {
    expect(moveTo(['a', 'b', 'c', 'd'], 0, 2)).toEqual(['b', 'c', 'a', 'd']);
    expect(moveTo(['a', 'b', 'c', 'd'], 3, 1)).toEqual(['a', 'd', 'b', 'c']);
  });
});
