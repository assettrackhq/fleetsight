import { describe, expect, it } from 'vitest';
import {
  addHole,
  addPart,
  addPoint,
  centreOf,
  contains,
  cornersOf,
  crosses,
  type Draft,
  dropPoint,
  dropRing,
  emptyDraft,
  isUnfinished,
  metresBetween,
  movePoint,
  offset,
  polygonsOf,
  problemOf,
  ringUnder,
  roundRadius,
  sketchOf,
  toDraft,
  toShape,
} from './geofence';

const yard = { lat: 57.7183, lon: 11.9402 };
const box = (at: number, size: number) => [
  { lat: at, lon: at },
  { lat: at, lon: at + size },
  { lat: at + size, lon: at + size },
  { lat: at + size, lon: at },
];
const square = box(0, 1);
const inner = box(0.25, 0.5);
const far = box(5, 1);

describe('geometry', () => {
  it('draws and tests a polygon across the 180° meridian the short way round', () => {
    const points = [
      { lat: 10, lon: 179 },
      { lat: 10, lon: -179 },
      { lat: 12, lon: -179 },
      { lat: 12, lon: 179 },
    ];
    const shape = { kind: 'polygon' as const, parts: [{ points, holes: [] }] };
    expect(polygonsOf(shape)[0]?.[0]?.map(([lon]) => lon)).toEqual([179, 181, 181, 179, 179]);
    expect([
      contains(shape, { lat: 11, lon: 179.5 }),
      contains(shape, { lat: 11, lon: -179.5 }),
      contains(shape, { lat: 11, lon: 0 }),
    ]).toEqual([true, true, false]);
    expect(problemOf(shape)).toBeNull();
    expect(Math.abs(centreOf(shape).lon)).toBe(180);
  });

  it('draws and tests a line across the 180° meridian the short way round', () => {
    const points = [
      { lat: 10, lon: 179.99 },
      { lat: 10, lon: -179.99 },
    ];
    const shape = { kind: 'line' as const, points, widthM: 200 };
    expect(cornersOf(shape).map(([lon]) => lon)).toEqual([179.99, 180.01]);
    expect([
      contains(shape, { lat: 10, lon: 180 }),
      contains(shape, { lat: 10, lon: -179.995 }),
      contains(shape, { lat: 10, lon: 0 }),
    ]).toEqual([true, true, false]);
  });

  it('offsets a point by the distance it then measures', () => {
    for (const bearing of [0, 90, 200]) {
      const there = offset(yard, 250, bearing);
      expect(metresBetween(yard, there)).toBeCloseTo(250, 3);
    }
  });

  it('draws a circle as a closed ring at its radius', () => {
    const [[ring = []] = []] = polygonsOf({ kind: 'circle', ...yard, radiusM: 180 });
    expect(ring[0]).toEqual(ring.at(-1));
    const [lon, lat] = ring[10] as [number, number];
    expect(metresBetween(yard, { lat, lon })).toBeCloseTo(180, 3);
  });

  it('closes a polygon by repeating its first corner', () => {
    const points = [yard, { lat: 57.72, lon: 11.94 }, { lat: 57.72, lon: 11.95 }];
    expect(polygonsOf({ kind: 'polygon', parts: [{ points, holes: [points] }] })).toEqual([
      [
        [
          [11.9402, 57.7183],
          [11.94, 57.72],
          [11.95, 57.72],
          [11.9402, 57.7183],
        ],
        [
          [11.9402, 57.7183],
          [11.94, 57.72],
          [11.95, 57.72],
          [11.9402, 57.7183],
        ],
      ],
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

  it('tells inside from outside, holes being outside', () => {
    const one = { kind: 'polygon' as const, parts: [{ points: square, holes: [] }] };
    expect(contains(one, { lat: 0.5, lon: 0.5 })).toBe(true);
    expect(contains(one, { lat: 0.5, lon: 1.5 })).toBe(false);
    const holed = { kind: 'polygon' as const, parts: [{ points: square, holes: [inner] }] };
    expect(contains(holed, { lat: 0.5, lon: 0.5 })).toBe(false);
    expect(contains(holed, { lat: 0.1, lon: 0.1 })).toBe(true);
    const two = { kind: 'polygon' as const, parts: [...one.parts, { points: far, holes: [] }] };
    expect(contains(two, { lat: 5.5, lon: 5.5 })).toBe(true);
    const circle = { kind: 'circle' as const, ...yard, radiusM: 100 };
    expect(contains(circle, offset(yard, 99, 45))).toBe(true);
    expect(contains(circle, offset(yard, 101, 45))).toBe(false);
  });

  it('refuses a hole that leaves its outline, and crossing edges in any ring', () => {
    const shape = (holes: (typeof square)[]) => ({
      kind: 'polygon' as const,
      parts: [{ points: square, holes }],
    });
    expect(problemOf(shape([inner]))).toBeNull();
    expect(problemOf(shape([box(0.5, 1)]))).toBe('hole_outside');
    expect(problemOf(shape([far]))).toBe('hole_outside');
    const bow = [inner[0], inner[2], inner[1], inner[3]] as typeof square;
    expect(problemOf(shape([bow]))).toBe('crosses');
  });

  it('rounds a radius the way a person types one', () => {
    expect(roundRadius(42.4)).toBe(42);
    expect(roundRadius(1234)).toBe(1230);
    expect(roundRadius(0.2)).toBe(1);
  });
});

describe('editing a draft', () => {
  const polygon = emptyDraft('polygon');

  it('adds corners in order and is a shape from the third', () => {
    let d = addPoint(polygon, { lat: 0, lon: 0 }, 0);
    d = addPoint(d, { lat: 0, lon: 1 }, 0);
    expect(toShape(d)).toBeNull();
    d = addPoint(d, { lat: 1, lon: 1 }, 0);
    expect(toShape(d)).toEqual({ kind: 'polygon', parts: d.parts });
  });

  it('moves and drops a corner of the ring it names', () => {
    const d: Draft = { ...polygon, parts: [{ points: [yard, yard, yard], holes: [square] }] };
    const hole = { part: 0, hole: 0 };
    expect(movePoint(d, hole, 1, yard).parts[0]?.holes[0]?.[1]).toEqual(yard);
    expect(dropPoint(d, hole, 0).parts[0]?.holes[0]).toHaveLength(3);
    expect(dropPoint(d, d.at, 0).parts[0]?.points).toHaveLength(2);
  });

  it('draws parts and holes, leaving unfinished rings out of the shape', () => {
    const click = (d: Draft, ring: typeof square) => ring.reduce((n, p) => addPoint(n, p, 0), d);
    let d = click(polygon, square);
    d = click(addHole(d), inner);
    d = addPart(d);
    expect(d.at).toEqual({ part: 1, hole: null });
    expect(toShape(d)).toEqual({ kind: 'polygon', parts: [{ points: square, holes: [inner] }] });
    d = click(d, far.slice(0, 2));
    expect(toShape(d)).toBeNull();
    d = click(d, far.slice(2));
    expect(toShape(d)?.kind === 'polygon' && toShape(d)).toMatchObject({ parts: [{}, {}] });
    d = dropRing({ ...d, at: { part: 0, hole: 0 } });
    expect(d.parts[0]?.holes).toEqual([]);
    d = dropRing({ ...d, at: { part: 0, hole: null } });
    expect(d.parts).toEqual([{ points: far, holes: [] }]);
    expect(dropRing(d).parts).toEqual([{ points: [], holes: [] }]);
  });

  it('is not a shape while any area or hole has one or two corners', () => {
    const ring = (n: number) => square.slice(0, n);
    const of = (parts: Draft['parts']): Draft => ({ ...polygon, parts });
    expect(toShape(of([{ points: square, holes: [ring(2)] }]))).toBeNull();
    expect(toShape(of([{ points: square, holes: [ring(1)] }]))).toBeNull();
    expect(
      toShape(
        of([
          { points: square, holes: [] },
          { points: ring(1), holes: [] },
        ]),
      ),
    ).toBeNull();
    expect(
      toShape(
        of([
          { points: [], holes: [inner] },
          { points: square, holes: [] },
        ]),
      ),
    ).toBeNull();
    expect(isUnfinished(of([{ points: square, holes: [ring(2)] }]))).toBe(true);
  });

  it('skips an area or a hole with no corners yet', () => {
    const empty = { points: [], holes: [] };
    const d: Draft = { ...polygon, parts: [{ points: square, holes: [[]] }, empty] };
    expect(isUnfinished(d)).toBe(false);
    expect(toShape(d)).toEqual({ kind: 'polygon', parts: [{ points: square, holes: [] }] });
  });

  it('shows the rings being drawn in the sketch while the shape waits', () => {
    const d: Draft = { ...polygon, parts: [{ points: square.slice(0, 2), holes: [] }] };
    expect(toShape(d)).toBeNull();
    expect(sketchOf(d)).toEqual({
      kind: 'polygon',
      parts: [{ points: square.slice(0, 2), holes: [] }],
    });
  });

  it('wants a circle radius and a line width of at least one metre', () => {
    const circle = addPoint(emptyDraft('circle'), yard, 300);
    expect(toShape({ ...circle, radiusM: 0.5 })).toBeNull();
    expect(toShape({ ...circle, radiusM: 1 })).toMatchObject({ radiusM: 1 });
    const route = addPoint(addPoint(emptyDraft('line'), yard, 0), offset(yard, 100, 90), 0);
    expect(toShape({ ...route, widthM: 0.5 })).toBeNull();
    expect(toShape({ ...route, widthM: 1 })).toMatchObject({ widthM: 1 });
  });

  it('takes a circle centre once, with the radius given', () => {
    const empty = emptyDraft('circle');
    const placed = addPoint(empty, yard, 300);
    expect(toShape(placed)).toEqual({ kind: 'circle', ...yard, radiusM: 300 });
    expect(addPoint(placed, { lat: 1, lon: 1 }, 50)).toBe(placed);
  });

  it('round-trips a saved shape', () => {
    const circle = { kind: 'circle' as const, ...yard, radiusM: 120 };
    expect(toShape(toDraft(circle))).toEqual(circle);
  });
});

describe('lines', () => {
  const route = [yard, offset(yard, 1000, 90)];
  const road = { kind: 'line' as const, points: route, widthM: 40 };

  it('holds a point within half its width of the route, ends included', () => {
    expect(contains(road, offset(offset(yard, 500, 90), 19, 0))).toBe(true);
    expect(contains(road, offset(offset(yard, 500, 90), 21, 0))).toBe(false);
    expect(contains(road, offset(yard, 19, 270))).toBe(true);
    expect(contains(road, offset(yard, 21, 270))).toBe(false);
  });

  it('is a shape from its second point and a width, and round-trips through the draft', () => {
    const one = addPoint(emptyDraft('line'), yard, 0);
    expect(toShape(addPoint(one, route[1] as typeof yard, 0))).toBeNull();
    expect(toShape({ ...addPoint(one, route[1] as typeof yard, 0), widthM: 40 })).toEqual(road);
    expect(toShape(toDraft(road))).toEqual(road);
  });
});

describe('picking a ring on the map', () => {
  const draft: Draft = {
    ...emptyDraft('polygon'),
    parts: [
      { points: square, holes: [inner] },
      { points: far, holes: [] },
    ],
  };

  it('picks another area or a hole, and nothing inside the ring being drawn', () => {
    expect(ringUnder(draft, { lat: 5.5, lon: 5.5 })).toEqual({ part: 1, hole: null });
    expect(ringUnder(draft, { lat: 0.5, lon: 0.5 })).toEqual({ part: 0, hole: 0 });
    expect(ringUnder(draft, { lat: 0.1, lon: 0.1 })).toBeNull();
    expect(ringUnder(draft, { lat: 3, lon: 3 })).toBeNull();
    const drawing = addHole({ ...draft, at: { part: 1, hole: null } });
    expect(ringUnder(drawing, { lat: 5.5, lon: 5.5 })).toBeNull();
  });
});
