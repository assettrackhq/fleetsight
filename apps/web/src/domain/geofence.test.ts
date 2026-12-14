import { describe, expect, it } from 'vitest';
import {
  addPoint,
  contains,
  crosses,
  type Draft,
  dropPoint,
  metresBetween,
  movePoint,
  offset,
  ringOf,
  roundRadius,
  toDraft,
  toShape,
} from './geofence';

const yard = { lat: 57.7183, lon: 11.9402 };

describe('geometry', () => {
  it('offsets a point by the distance it then measures', () => {
    for (const bearing of [0, 90, 200]) {
      const there = offset(yard, 250, bearing);
      expect(metresBetween(yard, there)).toBeCloseTo(250, 3);
    }
  });

  it('draws a circle as a closed ring at its radius', () => {
    const ring = ringOf({ kind: 'circle', ...yard, radiusM: 180 });
    expect(ring[0]).toEqual(ring.at(-1));
    const [lon, lat] = ring[10] as [number, number];
    expect(metresBetween(yard, { lat, lon })).toBeCloseTo(180, 3);
  });

  it('closes a polygon by repeating its first corner', () => {
    const points = [yard, { lat: 57.72, lon: 11.94 }, { lat: 57.72, lon: 11.95 }];
    expect(ringOf({ kind: 'polygon', points })).toEqual([
      [11.9402, 57.7183],
      [11.94, 57.72],
      [11.95, 57.72],
      [11.9402, 57.7183],
    ]);
  });

  it('finds crossing edges, not shared corners', () => {
    const square = [
      { lat: 0, lon: 0 },
      { lat: 0, lon: 1 },
      { lat: 1, lon: 1 },
      { lat: 1, lon: 0 },
    ];
    expect(crosses(square)).toBe(false);
    const bow = [square[0], square[2], square[1], square[3]] as typeof square;
    expect(crosses(bow)).toBe(true);
  });

  it('tells inside from outside', () => {
    const square = [
      { lat: 0, lon: 0 },
      { lat: 0, lon: 1 },
      { lat: 1, lon: 1 },
      { lat: 1, lon: 0 },
    ];
    expect(contains({ kind: 'polygon', points: square }, { lat: 0.5, lon: 0.5 })).toBe(true);
    expect(contains({ kind: 'polygon', points: square }, { lat: 0.5, lon: 1.5 })).toBe(false);
    const circle = { kind: 'circle' as const, ...yard, radiusM: 100 };
    expect(contains(circle, offset(yard, 99, 45))).toBe(true);
    expect(contains(circle, offset(yard, 101, 45))).toBe(false);
  });

  it('rounds a radius the way a person types one', () => {
    expect(roundRadius(42.4)).toBe(42);
    expect(roundRadius(1234)).toBe(1230);
    expect(roundRadius(0.2)).toBe(1);
  });
});

describe('editing a draft', () => {
  const polygon: Draft = { kind: 'polygon', points: [], radiusM: 0 };

  it('adds corners in order and is a shape from the third', () => {
    let d = addPoint(polygon, { lat: 0, lon: 0 }, 0);
    d = addPoint(d, { lat: 0, lon: 1 }, 0);
    expect(toShape(d)).toBeNull();
    d = addPoint(d, { lat: 1, lon: 1 }, 0);
    expect(toShape(d)).toEqual({ kind: 'polygon', points: d.points });
  });

  it('moves and drops a corner by its index', () => {
    const d: Draft = { ...polygon, points: [yard, yard, yard] };
    expect(movePoint(d, 1, { lat: 1, lon: 2 }).points[1]).toEqual({ lat: 1, lon: 2 });
    expect(dropPoint(d, 0).points).toHaveLength(2);
  });

  it('takes a circle centre once, with the radius given', () => {
    const empty: Draft = { kind: 'circle', points: [], radiusM: 0 };
    const placed = addPoint(empty, yard, 300);
    expect(toShape(placed)).toEqual({ kind: 'circle', ...yard, radiusM: 300 });
    expect(addPoint(placed, { lat: 1, lon: 1 }, 50)).toBe(placed);
  });

  it('round-trips a saved shape', () => {
    const circle = { kind: 'circle' as const, ...yard, radiusM: 120 };
    expect(toShape(toDraft(circle))).toEqual(circle);
  });
});
