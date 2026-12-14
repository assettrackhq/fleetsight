// Checks the layers resolve to what we meant: a trip the engine does not ship, the event work off,
// and a unit's own settings over them. A layer is a diff, so the test also pins that untouched
// calculators keep their shipped thresholds.

import { BUILTIN_CALCULATORS, resolveProfile } from 'fleet-telematics-engine';
import { describe, expect, it } from 'vitest';
import { CALCULATORS_LAYER, calculatorsFor } from './calculators.js';
import { TRIP_DEFAULTS, type TripSettings } from './tripSettings.js';

const profileOf = (settings: TripSettings, hasIgnition: boolean) =>
  resolveProfile('calculators', [CALCULATORS_LAYER, calculatorsFor(settings, hasIgnition)]).config;
const config = profileOf(TRIP_DEFAULTS, true);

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

  it('lets an idle run through one fix that reads as moving, and nothing else of it', () => {
    expect(config.idle?.behavior.maxInactiveS).toBeGreaterThan(0);
    expect({ ...config.idle, behavior: { ...config.idle?.behavior, maxInactiveS: 0 } }).toEqual(
      BUILTIN_CALCULATORS.idle,
    );
  });

  it('keeps the shipped behaviour of everything it does not name', () => {
    for (const slug of ['parking', 'geofence-visit', 'connectivity']) {
      expect(config[slug], slug).toEqual(BUILTIN_CALCULATORS[slug]);
    }
  });
});

describe("a unit's own settings", () => {
  const own: TripSettings = {
    detection: 'ignition',
    movingKmh: 7,
    stillSeconds: 300,
    minMovingSeconds: 30,
    shortestSeconds: 600,
    leastKm: 2,
    idleShortestSeconds: 120,
    gapMinutes: 5,
  };

  it('opens, holds and keeps a trip by its thresholds', () => {
    const trip = profileOf(own, true).trip;
    expect(trip?.selectors).toEqual([{ type: 'expression', expr: '$ignition && $speed > 7' }]);
    expect(trip?.behavior).toEqual({
      minActiveS: 30,
      maxActiveS: null,
      maxInactiveS: 300,
      minDurationS: 600,
      maxDurationS: null,
      minDistanceKm: 2,
    });
    expect(trip?.counters).toEqual(config.trip?.counters);
  });

  it('detects by speed when set to, and parks and stops by the same floor', () => {
    const profile = profileOf({ ...own, detection: 'speed' }, true);
    expect(profile.trip?.selectors).toEqual([{ type: 'expression', expr: '$speed > 7' }]);
    expect(profile.parking?.selectors).toEqual([{ type: 'expression', expr: '$speed <= 7' }]);
    expect(profile.stop?.selectors).toEqual([{ type: 'expression', expr: '$speed <= 7' }]);
  });

  it('detects by speed without an Ignition sensor, whatever it is set to', () => {
    const profile = profileOf(own, false);
    expect(profile.trip?.selectors).toEqual([{ type: 'expression', expr: '$speed > 7' }]);
    expect(profile.parking?.selectors).toEqual([{ type: 'expression', expr: '$speed <= 7' }]);
  });

  it('takes its idle minimum and keeps the install-wide blip', () => {
    const idle = profileOf(own, true).idle;
    expect(idle?.behavior).toMatchObject({ minActiveS: 120, minDurationS: 120 });
    expect(idle?.behavior.maxInactiveS).toBe(config.idle?.behavior.maxInactiveS);
    expect(idle?.selectors).toEqual(BUILTIN_CALCULATORS.idle?.selectors);
  });
});
