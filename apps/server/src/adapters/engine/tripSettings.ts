// A unit's trip settings: its own where it set them, the install's limits everywhere else.
import type { TripSettings, UnitTrip } from '@fleetsight-core/contract';
import { limits } from '../../config/limits.js';
import { MINUTE_MS, SECOND_MS } from '../../config/time.js';

export type { TripSettings };

/// The seconds are whole, as the engine counts them, whatever an install's variables say.
export const TRIP_DEFAULTS: TripSettings = {
  detection: 'ignition',
  movingKmh: limits.units.movingKmh,
  stillSeconds: Math.round(limits.units.stillInTrip / SECOND_MS),
  minMovingSeconds: Math.round(limits.units.tripMinMoving / SECOND_MS),
  shortestSeconds: Math.round(limits.units.tripShortest / SECOND_MS),
  leastKm: limits.units.tripLeastKm,
  idleShortestSeconds: Math.round(limits.units.idleShortest / SECOND_MS),
  gapMinutes: limits.units.silenceEnds / MINUTE_MS,
};

/// The settings the unit detects trips with, as stored: a missing key is the install default.
export function tripSettingsOf(row: { trip: Partial<TripSettings> }): TripSettings {
  return { ...TRIP_DEFAULTS, ...row.trip };
}

/// Without an Ignition sensor a unit detects by speed, whatever it is set to.
export const detectsBySpeed = (settings: TripSettings, hasIgnition: boolean) =>
  settings.detection === 'speed' || !hasIgnition;

export const stillMs = (settings: TripSettings) => settings.stillSeconds * SECOND_MS;
export const gapMs = (settings: TripSettings) => settings.gapMinutes * MINUTE_MS;

/// The unit's trip as the contract answers it: the detection it really uses.
export function tripAnswer(row: { trip: Partial<TripSettings> }, hasIgnition: boolean): UnitTrip {
  const settings = tripSettingsOf(row);
  return {
    settings: {
      ...settings,
      detection: detectsBySpeed(settings, hasIgnition) ? 'speed' : 'ignition',
    },
    own: Object.keys(row.trip) as UnitTrip['own'],
    ignitionSensor: hasIgnition,
  };
}
