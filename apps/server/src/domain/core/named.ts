// The fix a message's `params` carry under a reserved key, read off it once, so intake, the clock and
// the engine agree on what a message said. Every other parameter is the device's own, as sent.
import type { IngestPosition } from '@routly/contract';

/**
 * `valid` is the device's fix. The other three are the names a gateway gave values before
 * parameters were raw; telemetry's columns `acc`, `odometer_km` and `rssi` keep them for a message
 * that still carries one, and a message whose key set names one reads it from its column.
 */
export const NAMED = {
  valid: 'position.valid',
  ignition: 'engine.ignition.status',
  mileage: 'vehicle.mileage',
  signal: 'gsm.signal.level',
} as const;

const INT4 = 2 ** 31;

/**
 * `valid` is the device's word on its satellite fix, a reading: where a unit is comes from
 * `placeable`, which does not ask it.
 * The rest are undefined when the device did not send them, or sent something a column cannot
 * hold.
 */
export function namedOf(p: IngestPosition) {
  const params = p.params ?? {};
  const ignition = params[NAMED.ignition];
  const mileage = params[NAMED.mileage];
  const signal = params[NAMED.signal];
  return {
    valid: params[NAMED.valid] === true,
    acc: typeof ignition === 'boolean' ? ignition : undefined,
    odometerKm: typeof mileage === 'number' && Number.isFinite(mileage) ? mileage : undefined,
    rssi:
      typeof signal === 'number' && Number.isInteger(signal) && Math.abs(signal) < INT4
        ? signal
        : undefined,
  };
}

/// Coordinates a unit can be placed at, fix or not: inside the globe and not 0,0, which a receiver
/// with nothing reports and nobody drives in the Gulf of Guinea; a negative or non-finite speed is
/// a receiver's garbage too.
export function placeableAt(lat: number, lon: number, speed: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lon) <= 180 &&
    !(Math.abs(lat) < 1e-3 && Math.abs(lon) < 1e-3) &&
    Number.isFinite(speed) &&
    speed >= 0
  );
}

export function placeable(p: IngestPosition): boolean {
  return placeableAt(p['position.latitude'], p['position.longitude'], p['position.speed']);
}
