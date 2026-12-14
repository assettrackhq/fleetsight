// Which intervals this install computes, as one profile layer the engine resolves.
// A layer is a diff onto the engine's own defaults, so a changed default still reaches us.

import type { BUILTIN_CALCULATORS, ProfileLayer } from 'fleet-telematics-engine';
import { limits } from '../../config/limits.js';

/**
 * One calculator document, as the engine's own bundle holds them.
 *
 * The engine keeps `Calculator` behind its entry point and exports the bundle
 * instead, so the type comes off the bundle. Same type, no deep import into a
 * dependency's `src/`.
 */
type CalculatorDocument = (typeof BUILTIN_CALCULATORS)[string];

/**
 * A journey, as a logbook means it.
 *
 * The engine ships no trip calculator: its `BUILTIN_ACTIVITY_SLUGS` reserves
 * the slug for the platform's `TripCalculator`, which runs off the old
 * event path. We are on the interval path only, so the trip is a document like
 * every other calculator here — the same thresholds, read by the same runner.
 *
 * Ignition and speed together. Ignition alone opens a trip for a van idling at
 * a kerb; speed alone opens one for a vehicle on a ferry. The floor is the
 * unit list's `movingKmh` rather than zero because a parked unit's GPS drifts
 * by a km/h or two.
 */
const trip: CalculatorDocument = {
  slug: 'trip',
  name: 'Trip',
  severity: 'LOW',
  isEnabled: true,
  partitionBy: null,
  selectors: [{ type: 'expression', expr: `$ignition && $speed > ${limits.units.movingKmh}` }],
  behavior: {
    minActiveS: limits.units.tripMinMoving / 1000,
    maxActiveS: null,
    /// Standing still a while stays inside the trip: a light, a gate, a drop-off. Past that it is
    /// two journeys, which is what the driver would write down. A unit's status reads the same.
    maxInactiveS: Math.round(limits.units.stillInTrip / 1000),
    minDurationS: limits.units.tripShortest / 1000,
    maxDurationS: null,
    /// A vehicle shunting around a yard clears any time limit and has been nowhere.
    minDistanceKm: limits.units.tripLeastKm,
  },
  counters: [
    { type: 'duration', as: 'duration' },
    { type: 'distance', as: 'distance' },
    /// The drawn line, so a day's track needs no second pass over telemetry.
    { type: 'route', as: 'route' },
    { type: 'parameter', sensor: 'speed', method: 'max', as: 'maxSpeed' },
    { type: 'parameter', sensor: 'mileage', method: 'first', as: 'odometerStart' },
    { type: 'parameter', sensor: 'mileage', method: 'last', as: 'odometerEnd' },
  ],
  /// Nothing to deliver: a trip beginning is not an alarm, and this install has no alert fan-out.
  notifications: { onStart: null, onEnd: null },
  scoring: null,
};

/**
 * What this install computes, as a diff onto `BUILTIN_CALCULATORS`.
 *
 * Only the keys we change, and an array in a layer replaces the shipped one.
 * Speeding and the three harsh calculators are the event board's half of the
 * work and wait for it. A stop takes the trip's moving floor: the engine's own
 * `$speed == 0` misses a parked unit whose fix drifts. Idling keeps its shipped
 * `$speed < 5`, so a crawl in a jam counts as idle inside the trip, which is
 * what a trip's idle time reads, and takes a window of its own: the engine's zero
 * splits an idle at one spiked fix, and two halves under the five-minute floor
 * are no idle at all. Parkings, geofence visits and silence keep
 * their shipped thresholds, so a change to those defaults reaches us on the
 * next release.
 */
export const CALCULATORS_LAYER: ProfileLayer = {
  scope: 'SYSTEM',
  id: 'fleetsight-core',
  config: {
    trip,
    idle: { behavior: { maxInactiveS: Math.round(limits.units.idleBlip / 1000) } },
    stop: { selectors: [{ type: 'expression', expr: `$speed <= ${limits.units.movingKmh}` }] },
    speeding: { isEnabled: false },
    'harsh-acceleration': { isEnabled: false },
    'harsh-braking': { isEnabled: false },
    'harsh-cornering': { isEnabled: false },
  },
};

/** The interval types the console knows how to show. Used by the trips and track routes. */
export const TRIP_TYPE = 'trip';
