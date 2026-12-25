// A stored message as a sensor set reads it: its parameters with the columns laid over them, and
// the keys it carried.

import type { Row } from '../../db/schema/shared.js';
import type { telemetry } from '../../db/schema.js';
import { NAMED } from '../core/index.js';
import type { Input, Params } from '../sensors/index.js';
import type { CapturedInput } from './capturedInputs.js';

/** Every key a telemetry column holds, read from the column rather than from `sensor_change`. */
export const OVERLAY: readonly string[] = [
  'position.valid',
  'engine.ignition.status',
  'vehicle.mileage',
  'gsm.signal.level',
  'position.speed',
  'position.direction',
  'position.altitude',
  'position.latitude',
  'position.longitude',
  'position.satellites',
];

/// Carried by every message whatever its key set says. Satellites are not among them: JT/T 808
/// sends them only in addition 0x31, and the column holds 0 when it was absent.
export const ALWAYS: readonly string[] = [
  'position.valid',
  'position.speed',
  'position.direction',
  'position.altitude',
  'position.latitude',
  'position.longitude',
];

export type MessageRow = Omit<Row<typeof telemetry>, 'keysId'> & { keys: string[] | null };

export type Moment = MessageRow | CapturedInput;
export type DerivedInput = Input & { origin: Moment };

/// Telemetry has one row per (ident, at); events also need their id to separate a millisecond's siblings.
export type MomentCursor =
  | { at: Date; captured: null }
  | { at: Date; id: string; captured: CapturedInput['captured'] };
export type MomentBound = Date | MomentCursor;
export const momentAt = (bound: MomentBound | null): Date | null =>
  bound instanceof Date ? bound : (bound?.at ?? null);
export const momentCursor = (moment: Moment): MomentCursor =>
  'captured' in moment
    ? { at: moment.at, id: moment.id, captured: moment.captured }
    : { at: moment.at, captured: null };

/** Telemetry precedes event ids at one millisecond; back pages reverse the same total order.
 * Event ids use explicit binary comparisons, matching the captured SQL's C collation. */
export const compareMoments = (
  a: { at: Date; id?: string; captured?: CapturedInput['captured'] },
  b: { at: Date; id?: string; captured?: CapturedInput['captured'] },
) => {
  const at = a.at.getTime() - b.at.getTime();
  const source = Number('captured' in a) - Number('captured' in b);
  const left = a.id ?? '';
  const right = b.id ?? '';
  const ids = left === right ? 0 : left < right ? -1 : 1;
  return at || source || (a.captured !== undefined && a.captured === b.captured ? ids : 0);
};

/// The device's own fix, kept in `telemetry.fix` from the `position.valid` it sent.
export const FIX = 'position.fix';

/// A message that carried one of the old names (stored before parameters were raw, or sent by a
/// gateway that still names them) reads it from the column that keeps what the device sent; any
/// other message's `acc` and `odometer_km` hold what the unit's sensors read.
const carriedOf = (row: MessageRow, key: string) => row.keys === null || row.keys.includes(key);

/** `position.valid` says the coordinates are placed; the device's own fix, when it gave one, is
 * `position.fix`, a reading that decides nothing. */
export const namedColumns = (row: MessageRow): Params => ({
  [NAMED.valid]: row.valid,
  ...(row.fix === null ? {} : { [FIX]: row.fix }),
  ...(carriedOf(row, NAMED.ignition) ? { [NAMED.ignition]: row.acc } : {}),
  ...(carriedOf(row, NAMED.mileage) ? { [NAMED.mileage]: row.odometerKm } : {}),
  ...(carriedOf(row, NAMED.signal) ? { [NAMED.signal]: row.rssi } : {}),
});

const columnParams = (row: MessageRow): Params => ({
  ...namedColumns(row),
  'position.speed': row.speedKmh,
  'position.direction': row.headingDeg,
  'position.altitude': row.altitudeM,
  'position.latitude': row.lat,
  'position.longitude': row.lon,
  'position.satellites': row.satellites,
});

/// What a message without a fix does not carry, whatever its key set says: the columns hold the
/// last fix or nothing.
export const FIXED: readonly string[] = ALWAYS.filter((k) => k !== 'position.valid');

/**
 * `rows` oldest first, `params[i]` what was in force at `rows[i]`. A message without a fix still
 * carries its parameters, but not the position keys that come from the fix.
 */
export const inputsOf = (
  rows: readonly Moment[],
  params: Params[],
  captured: CapturedInput[] = [],
): DerivedInput[] => {
  // Raw telemetry follows mixed chronology, but params remain aligned to telemetry rows alone.
  const telemetry = rows.filter((row): row is MessageRow => !('captured' in row));
  const derived = telemetry.map((row, i) => {
    const all = { ...params[i], ...columnParams(row) };
    /// The key set names the parameter the fix was read from, not the column that keeps it.
    const fix = row.fix === null ? [] : [FIX];
    if (row.valid)
      return {
        at: row.at,
        params: all,
        keys: row.keys === null ? null : new Set([...row.keys, ...ALWAYS, ...fix]),
        origin: row,
      };
    // A row stored before key sets carried every key it has a value for.
    const keys = new Set([...(row.keys ?? Object.keys(all)), ...fix, 'position.valid']);
    for (const k of FIXED) keys.delete(k);
    return { at: row.at, params: all, keys, origin: row };
  });
  const events = [...rows.filter((row) => 'captured' in row), ...captured].map((row) => ({
    ...row,
    origin: row,
  }));
  return [...derived, ...events].sort(compareMoments);
};
