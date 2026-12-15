// A polygon zone's rules, refused one by one as a person reads them, and the shape's way into the
// table and back: one part is a GeoJSON Polygon, several a MultiPolygon, a row saved as one ring
// before parts existed reads as one part.
import type { ZonePart, ZoneShape } from '@fleetsight-core/contract';
import { isPointInGeofence } from 'fleet-telematics-engine';
import { expect, it } from 'vitest';
import { geofenceOf } from '../../adapters/engine/zones.js';
import { limits } from '../../config/limits.js';
import { shapeOf, toStored } from './shape.js';

/// A square of side `size` degrees with its south-west corner at lat, lon.
const box = (lat: number, lon: number, size: number) => [
  { lat, lon },
  { lat, lon: lon + size },
  { lat: lat + size, lon: lon + size },
  { lat: lat + size, lon },
];
const outline = box(0, 0, 10);
const polygon = (...parts: ZonePart[]): ZoneShape => ({ kind: 'polygon', parts });
const why = (shape: ZoneShape) => {
  const stored = toStored(shape);
  return 'error' in stored ? stored.error : undefined;
};

it('takes a part with holes, and parts that lie apart or in another part’s hole', () => {
  expect(why(polygon({ points: outline, holes: [box(1, 1, 2), box(5, 5, 2)] }))).toBeUndefined();
  expect(
    why(
      polygon(
        { points: outline, holes: [box(2, 2, 6)] },
        { points: box(3, 3, 2), holes: [] },
        { points: box(20, 20, 1), holes: [] },
      ),
    ),
  ).toBeUndefined();
});

it('refuses each ring that is not one, naming it', () => {
  const line = [
    { lat: 1, lon: 1 },
    { lat: 2, lon: 2 },
    { lat: 3, lon: 3 },
  ];
  const bowtie = [outline[0], outline[2], outline[1], outline[3]] as typeof outline;
  const twice = [outline[0], outline[0], outline[1], outline[1]] as typeof outline;
  expect(why(polygon({ points: bowtie, holes: [] }))).toBe(
    'the outline’s edges cross; draw it without crossings',
  );
  expect(why(polygon({ points: line, holes: [] }))).toBe(
    'the outline needs an area: its points lie on one line',
  );
  const almost = [
    { lat: 59.1, lon: 18.1 },
    { lat: 59.2, lon: 18.2 },
    { lat: 59.3, lon: 18.3 },
  ];
  expect(why(polygon({ points: almost, holes: [] }))).toBe(
    'the outline needs an area: its points lie on one line',
  );
  const round = [
    { lat: 80, lon: 0 },
    { lat: 80, lon: 120 },
    { lat: 80, lon: -120 },
  ];
  expect(why(polygon({ points: round, holes: [] }))).toBe(
    'the outline goes round a pole; draw it without circling the pole',
  );
  expect(why(polygon({ points: outline, holes: [twice] }))).toBe(
    'hole 1 needs at least three different points',
  );
  const bowHole = [
    { lat: 1, lon: 1 },
    { lat: 3, lon: 3 },
    { lat: 1, lon: 3 },
    { lat: 3, lon: 1 },
  ];
  expect(
    why(polygon({ points: box(20, 20, 1), holes: [] }, { points: outline, holes: [bowHole] })),
  ).toBe('part 2’s hole 1’s edges cross; draw it without crossings');
});

it('refuses a hole that leaves, touches or crosses its outline, or meets another hole', () => {
  const notInside =
    'hole 1 is not wholly inside the outline; a hole lies inside its outline without touching it';
  expect(why(polygon({ points: outline, holes: [box(20, 20, 1)] }))).toBe(notInside);
  expect(why(polygon({ points: outline, holes: [box(8, 8, 4)] }))).toBe(notInside);
  expect(why(polygon({ points: outline, holes: [box(0, 2, 2)] }))).toBe(notInside);
  const meet = 'holes 1 and 2 touch or overlap; draw them apart';
  expect(why(polygon({ points: outline, holes: [box(1, 1, 3), box(3, 3, 3)] }))).toBe(meet);
  expect(why(polygon({ points: outline, holes: [box(1, 1, 6), box(2, 2, 2)] }))).toBe(meet);
  expect(why(polygon({ points: outline, holes: [box(1, 1, 2), box(3, 1, 2)] }))).toBe(meet);
});

it('refuses parts that overlap, touch or lie one inside the other', () => {
  const meet = 'parts 1 and 2 touch or overlap; draw them apart';
  const part = (points: typeof outline, holes: (typeof outline)[] = []) => ({ points, holes });
  expect(why(polygon(part(outline), part(box(5, 5, 10))))).toBe(meet);
  expect(why(polygon(part(outline), part(box(10, 0, 5))))).toBe(meet);
  expect(why(polygon(part(outline), part(box(2, 2, 2))))).toBe(meet);
  expect(why(polygon(part(box(2, 2, 2)), part(outline)))).toBe(meet);
  expect(why(polygon(part(outline, [box(2, 2, 2)]), part(box(1, 1, 4))))).toBe(meet);
  expect(why(polygon(part(box(30, 30, 1)), part(outline), part(box(2, 2, 2))))).toBe(
    'parts 2 and 3 touch or overlap; draw them apart',
  );
});

it('counts every point of every ring against the limit', () => {
  const most = limits.zones.points;
  const holes = Array.from({ length: Math.ceil(most / 4) }, (_, i) =>
    box(0.1 + (i % 40) * 0.2, 0.1 + Math.floor(i / 40) * 0.2, 0.1),
  );
  const count = 4 + holes.length * 4;
  expect(why(polygon({ points: box(0, 0, 100), holes }))).toBe(
    `a polygon may have at most ${most} points, outlines and holes together; this one has ${count}`,
  );
});

it('keeps one part as a Polygon and several as a MultiPolygon, closed, and reads both back', () => {
  const one = polygon({ points: outline, holes: [box(1, 1, 2)] });
  const stored = toStored(one);
  expect(stored).toMatchObject({
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [0, 0],
          [10, 0],
          [10, 10],
          [0, 10],
          [0, 0],
        ],
        [
          [1, 1],
          [3, 1],
          [3, 3],
          [1, 3],
          [1, 1],
        ],
      ],
    },
    centerLat: 5,
    centerLon: 5,
  });
  if ('error' in stored) throw new Error(stored.error);
  expect(shapeOf(stored)).toEqual(one);

  const two = polygon({ points: outline, holes: [] }, { points: box(20, 20, 2), holes: [] });
  const both = toStored(two);
  if ('error' in both) throw new Error(both.error);
  expect(both.geometry?.type).toBe('MultiPolygon');
  expect(both.geometry?.coordinates).toHaveLength(2);
  expect(shapeOf(both)).toEqual(two);

  /// A ring sent closed, or with a corner twice, is the same ring.
  const sentClosed = polygon({ points: [...outline, outline[0]!, outline[0]!], holes: [] });
  expect(shapeOf(toStored(sentClosed) as never)).toEqual(polygon({ points: outline, holes: [] }));
});

it('reads a row saved as one closed ring before parts existed as one part without holes', () => {
  const row = {
    kind: 'polygon' as const,
    geometry: {
      type: 'Polygon' as const,
      coordinates: [
        [
          [18, 59],
          [18.01, 59],
          [18.01, 59.01],
          [18, 59],
        ],
      ] as [number, number][][],
    },
    centerLat: 59,
    centerLon: 18,
    radiusM: null,
  };
  expect(shapeOf(row)).toEqual({
    kind: 'polygon',
    parts: [
      {
        points: [
          { lat: 59, lon: 18 },
          { lat: 59, lon: 18.01 },
          { lat: 59.01, lon: 18.01 },
        ],
        holes: [],
      },
    ],
  });
});

const route = (...points: [number, number][]): ZoneShape => ({
  kind: 'line',
  points: points.map(([lat, lon]) => ({ lat, lon })),
  widthM: 40,
});

it('keeps a line as a LineString with half its width as the radius, and reads it back', () => {
  const shape = route([59.3, 18.0], [59.31, 18.02], [59.32, 18.0]);
  const stored = toStored(shape);
  expect(stored).toMatchObject({
    kind: 'line',
    geometry: {
      type: 'LineString',
      coordinates: [
        [18.0, 59.3],
        [18.02, 59.31],
        [18.0, 59.32],
      ],
    },
    radiusM: 20,
  });
  expect(shapeOf(stored as Parameters<typeof shapeOf>[0])).toEqual(shape);
});

it('keeps a point a track repeats only once', () => {
  const stored = toStored(route([1, 1], [2, 2], [2, 2], [3, 3]));
  expect(stored).toMatchObject({
    geometry: {
      coordinates: [
        [1, 1],
        [2, 2],
        [3, 3],
      ],
    },
  });
});

it('refuses a line with no length or too many points', () => {
  expect(why(route([1, 1], [1, 1]))).toBe(
    'the line needs a length: its points are all the same place',
  );
  /// A step across the 180° meridian runs the short way, as the engine measures it.
  expect(why(route([0, 170], [0, -170]))).toBeUndefined();
  /// A route that comes back on itself is a line still, and the first and last may meet.
  expect(why(route([0, 170], [0, 175], [0, 170]))).toBeUndefined();
  const many = Array.from({ length: limits.zones.points + 1 }, (_, i): [number, number] => [
    0,
    i / 10,
  ]);
  expect(why(route(...many))).toBe(
    `a line may have at most ${limits.zones.points} points; this one has ${many.length}`,
  );
});

it('keeps a zone drawn across the 180° meridian as drawn and tests it the short way round', () => {
  const across = [
    { lat: 10, lon: 179 },
    { lat: 10, lon: -179 },
    { lat: 12, lon: -179 },
    { lat: 12, lon: 179 },
  ];
  const hole = [
    { lat: 10.5, lon: 179.8 },
    { lat: 10.5, lon: -179.8 },
    { lat: 11.5, lon: -179.8 },
    { lat: 11.5, lon: 179.8 },
  ];
  const shape = polygon({ points: across, holes: [hole] });
  const stored = toStored(shape);
  if ('error' in stored) throw new Error(stored.error);
  expect(shapeOf(stored)).toEqual(shape);
  expect(Math.abs(stored.centerLon)).toBeGreaterThan(179);
  const zone = geofenceOf({ id: 'z', ...stored });
  const inside = (lat: number, lon: number) => isPointInGeofence(lat, lon, zone);
  expect([inside(10.2, 179.5), inside(10.2, -179.5), inside(11, 180), inside(11, -180)]).toEqual([
    true,
    true,
    false,
    false,
  ]);
  expect([inside(10.2, 0), inside(10.2, 178.5), inside(10.2, -178.5)]).toEqual([
    false,
    false,
    false,
  ]);

  /// The same part a whole turn away still overlaps it.
  expect(
    why(polygon({ points: across, holes: [] }, { points: box(10.5, -179.5, 1), holes: [] })),
  ).toBe('parts 1 and 2 touch or overlap; draw them apart');
});
