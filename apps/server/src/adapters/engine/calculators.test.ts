// Checks the layer resolves to what we meant: a trip the engine does not ship, the event work off.
// A layer is a diff, so the test also pins that untouched calculators keep their shipped thresholds.

import { BUILTIN_CALCULATORS, resolveProfile } from 'fleet-telematics-engine';
import { describe, expect, it } from 'vitest';
import { CALCULATORS_LAYER } from './calculators.js';

const { config } = resolveProfile('calculators', [CALCULATORS_LAYER]);

describe('the calculator layer', () => {
  it('adds a trip, which the engine itself does not ship', () => {
    expect(BUILTIN_CALCULATORS.trip).toBeUndefined();
    expect(config.trip?.isEnabled).toBe(true);
    expect(config.trip?.selectors).toEqual([
      { type: 'expression', expr: '$ignition && $speed > 3' },
    ]);
    expect(config.trip?.counters.map((counter) => counter.as)).toEqual([
      'duration',
      'distance',
      'route',
      'maxSpeed',
      'avgSpeed',
      'odometerStart',
      'odometerEnd',
    ]);
    expect(config.trip?.behavior.minDistanceKm).toBe(0.3);
  });

  it('leaves speeding and harsh driving to the event board', () => {
    for (const slug of ['speeding', 'harsh-acceleration', 'harsh-braking', 'harsh-cornering']) {
      expect(config[slug]?.isEnabled, slug).toBe(false);
    }
  });

  it("gives the stop the trip's floor, so a parked unit's drifting fix still stops it", () => {
    expect(config.stop?.selectors).toEqual([{ type: 'expression', expr: '$speed <= 3' }]);
    expect({ ...config.stop, selectors: [] }).toEqual({
      ...BUILTIN_CALCULATORS.stop,
      selectors: [],
    });
  });

  it('keeps the shipped behaviour of everything it does not name', () => {
    for (const slug of ['idle', 'parking', 'geofence-visit', 'connectivity']) {
      expect(config[slug], slug).toEqual(BUILTIN_CALCULATORS[slug]);
    }
  });
});
