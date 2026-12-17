import type { IngestPosition } from '@fleetsight/contract';
import { expect, it } from 'vitest';
import { namedOf, placeable } from './named.js';

const fix = (params?: IngestPosition['params']): IngestPosition => ({
  ident: 'cam',
  timestamp: '2026-05-04T10:00:00.000Z',
  receivedAt: '2026-05-04T10:00:00.000Z',
  'position.latitude': 57.7,
  'position.longitude': 11.9,
  'position.speed': 30,
  'position.direction': 90,
  'position.altitude': 20,
  params,
});

it('reads the fix and the old names a column keeps, and nothing a column cannot hold', () => {
  expect(
    namedOf(
      fix({
        'position.valid': true,
        'engine.ignition.status': false,
        'vehicle.mileage': 0,
        'gsm.signal.level': 31,
        'teltonika.239': 1,
      }),
    ),
  ).toEqual({ valid: true, acc: false, odometerKm: 0, rssi: 31 });
  /// No word on the fix is no fix; the rest stay unsaid, so the unit keeps what it had.
  const unsaid = { valid: false, acc: undefined, odometerKm: undefined, rssi: undefined };
  expect(namedOf(fix())).toEqual(unsaid);
  expect(
    namedOf(
      fix({
        'position.valid': 'yes',
        'engine.ignition.status': 1,
        'vehicle.mileage': '12',
        'gsm.signal.level': 2 ** 40,
      }),
    ),
  ).toEqual(unsaid);
});

it('places a position without a fix, and nothing at 0,0, off the globe or at a negative speed', () => {
  const at = (over: Partial<IngestPosition>) =>
    placeable({ ...fix({ 'position.valid': false }), ...over });
  expect(at({})).toBe(true);
  expect(at({ 'position.latitude': 0, 'position.longitude': 0 })).toBe(false);
  expect(at({ 'position.latitude': 91 })).toBe(false);
  expect(at({ 'position.longitude': Number.NaN })).toBe(false);
  expect(at({ 'position.speed': -1 })).toBe(false);
});
