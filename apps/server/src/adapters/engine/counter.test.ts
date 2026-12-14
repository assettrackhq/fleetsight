import { expect, it } from 'vitest';
import { limits } from '../../config/limits.js';
import { countedKm } from './counter.js';

it('takes the counter’s difference when it ran forward about as far as the fixes did', () => {
  expect(countedKm(1000, 1020, 18.4)).toBe(20);
  /// GPS misses a tunnel and cuts corners: a short trip may read rather more on the counter.
  expect(countedKm(1000, 1001.2, 0.3)).toBe(1.2);
});

it('keeps the GPS distance for a counter that read 0, went back, or jumped', () => {
  expect(countedKm(0, 1020, 18.4)).toBe(18.4);
  expect(countedKm(1020, 1000, 18.4)).toBe(18.4);
  expect(countedKm(1000, 1000, 18.4)).toBe(18.4);
  const most = 18.4 * limits.trips.counterGpsRatio + limits.trips.counterGpsSlackKm;
  expect(countedKm(1000, 1000 + most + 0.1, 18.4)).toBe(18.4);
  /// A counter reported rarely: its first reading came 38 km into a 40 km trip.
  expect(countedKm(1000, 1002, 40)).toBe(40);
  const least = 18.4 / limits.trips.counterGpsRatio - limits.trips.counterGpsSlackKm;
  expect(countedKm(1000, 1000 + least - 0.1, 18.4)).toBe(18.4);
  expect(countedKm(null, 1020, 18.4)).toBe(18.4);
  expect(countedKm(1000, undefined, 18.4)).toBe(18.4);
});
