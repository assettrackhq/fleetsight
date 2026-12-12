// The four parameters the server reads into columns of its own (`valid`, `acc`, `odometer_km`, `rssi`),
// read off a message once, so intake, the clock and the engine agree on what a message said.
import type { IngestPosition } from '@fleetsight-core/contract';

export const NAMED = {
  valid: 'position.valid',
  ignition: 'engine.ignition.status',
  mileage: 'vehicle.mileage',
  signal: 'gsm.signal.level',
} as const;

const INT4 = 2 ** 31;

/**
 * A fix counts only when the device said so: a message without `position.valid` moves nothing.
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
