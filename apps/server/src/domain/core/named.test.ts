import type { IngestPosition } from '@fleetsight-core/contract';
import { expect, it } from 'vitest';
import { namedOf } from './named.js';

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

it('reads the four columns from the parameters, and nothing from what a column cannot hold', () => {
  expect(
    namedOf(
      fix({
        'position.valid': true,
        'engine.ignition.status': false,
        'vehicle.mileage': 0,
        'gsm.signal.level': 31,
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
