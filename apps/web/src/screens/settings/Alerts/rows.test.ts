import { afterEach, describe, expect, it } from 'vitest';
import { setMeasurement, showSpeed, storeSpeed } from '@/format';
import { typedNumber } from './rows';

afterEach(() => setMeasurement({ speed: 'kmh', distance: 'km', volume: 'l', temperature: 'c' }));

describe('an alert number bound', () => {
  it('converts a typed speed back to metric and keeps the same typed figure', () => {
    setMeasurement({ speed: 'mph', distance: 'km', volume: 'l', temperature: 'c' });
    const metric = storeSpeed(55);
    expect(typedNumber('55', metric, { show: showSpeed, store: storeSpeed })).toBeUndefined();
    expect(typedNumber('60', metric, { show: showSpeed, store: storeSpeed })).toBeCloseTo(
      60 * 1.609344,
      10,
    );
    expect(
      typedNumber('not a number', metric, { show: showSpeed, store: storeSpeed }),
    ).toBeUndefined();
    expect(typedNumber('', metric, { show: showSpeed, store: storeSpeed })).toBeNull();
  });

  it('leaves a sensor bound in its own unit', () => {
    setMeasurement({ speed: 'mph', distance: 'km', volume: 'l', temperature: 'c' });
    expect(typedNumber('90', 90)).toBeUndefined();
    expect(typedNumber('95', 90)).toBe(95);
  });
});
