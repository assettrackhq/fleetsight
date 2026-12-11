import { expect, test } from 'vitest';
import { unit } from './fixtures/units';
import { advance, phaseAt } from './live';

test('the loop drives, stops in the trip, drives on and parks, counting only driven seconds', () => {
  expect(phaseAt(10)).toMatchObject({ status: 'moving', driven: 10 });
  expect(phaseAt(75)).toMatchObject({ status: 'idle', for: 5, driven: 70 });
  expect(phaseAt(100)).toMatchObject({ status: 'moving', driven: 85 });
  expect(phaseAt(140)).toMatchObject({ status: 'stopped', driven: 110 });
  expect(phaseAt(150 + 10)).toMatchObject({ status: 'moving', driven: 120 });
});

test('a moving unit moves, a parked one stands, an offline one is left alone', () => {
  const car = unit('v1', 'Van', 'A', 'moving', { lat: 57.7, lon: 11.9, speedKmh: 50 });
  const gone = unit('v6', 'Gone', 'B', 'offline', { lat: 57.7, lon: 11.9 });
  const t0 = 1_000_000;
  advance([car, gone], t0);
  const first = { lat: car.lat, lon: car.lon };
  advance([car, gone], t0 + 10_000);
  expect(car.status).toBe('moving');
  expect(car.lat).not.toBe(first.lat);
  advance([car, gone], t0 + 140_000);
  const parked = { lat: car.lat, lon: car.lon };
  advance([car, gone], t0 + 145_000);
  expect(car.status).toBe('stopped');
  expect({ lat: car.lat, lon: car.lon }).toEqual(parked);
  expect(gone).toMatchObject({ status: 'offline', lat: 57.7, lon: 11.9 });
});
