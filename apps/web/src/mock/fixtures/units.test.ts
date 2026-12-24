import { afterEach, expect, test } from 'vitest';
import { back, DAY } from './time';
import { unit, visitsOf, withZones, zones } from './units';

const square = (lat: number, lon: number, d: number) => [
  { lat: lat - d, lon: lon - d },
  { lat: lat - d, lon: lon + d },
  { lat: lat + d, lon: lon + d },
  { lat: lat + d, lon: lon - d },
];

/** Two parts, the first with a hole in its middle. */
const ringed = {
  id: 'zt',
  name: 'Atest',
  shape: {
    kind: 'polygon' as const,
    parts: [
      { points: square(50, 10, 0.1), holes: [square(50, 10, 0.02)] },
      { points: square(51, 10, 0.1), holes: [] },
    ],
  },
  colour: '#123456',
  description: null,
  unitGroups: [],
  createdAt: back(DAY),
  updatedAt: back(DAY),
};

const at = (latitude: number, longitude: number) =>
  unit('v9', 'Test', 'T', 'stopped', { position: { latitude, longitude } });

afterEach(() => {
  const i = zones.indexOf(ringed);
  if (i >= 0) zones.splice(i, 1);
});

test('a unit is in the zones its fix is inside, counting every part and no hole', () => {
  zones.push(ringed);
  const look = { id: 'zt', name: 'Atest', colour: '#123456' };
  expect(withZones(at(50.05, 10)).zones).toEqual([look]);
  expect(withZones(at(51, 10)).zones).toEqual([look]);
  expect(withZones(at(50, 10)).zones).toEqual([]);
  expect(withZones(at(52, 10)).zones).toEqual([]);
});

test('the demo depot holds the unit parked on it', () => {
  const depot = zones.find((z) => z.id === 'z1');
  if (depot?.shape.kind !== 'circle') throw new Error('the demo depot is not a circle');
  expect(withZones(at(depot.shape.lat, depot.shape.lon)).zones.map((z) => z.id)).toEqual(['z1']);
});

test('visits come newest first, the open ones without a leaving time', () => {
  const depot = zones.find((z) => z.id === 'z1');
  if (!depot) throw new Error('no depot');
  const visits = visitsOf(depot);
  expect(visits.length).toBeGreaterThan(0);
  const entered = visits.map((v) => v.enteredAt);
  expect(entered).toEqual([...entered].sort().reverse());
  for (const v of visits) {
    if (v.leftAt) expect(v.dwellS).toBe((Date.parse(v.leftAt) - Date.parse(v.enteredAt)) / 1000);
    expect(v.zoneId).toBe('z1');
  }
  expect(visits.some((v) => v.leftAt === null)).toBe(true);
});
