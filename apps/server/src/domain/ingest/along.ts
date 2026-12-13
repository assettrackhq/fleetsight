// A stored message as a sensor set reads it: its parameters with the columns laid over them, and
// the keys it carried.
import type { Row } from '../../db/schema/shared.js';
import type { telemetry } from '../../db/schema.js';
import { NAMED } from '../core/index.js';
import type { Input, Params } from '../sensors/index.js';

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

/** The four parameters the server keeps columns for, as a message's params show them. */
export const namedColumns = (row: MessageRow): Params => ({
  [NAMED.valid]: row.valid,
  [NAMED.ignition]: row.acc,
  [NAMED.mileage]: row.odometerKm,
  [NAMED.signal]: row.rssi,
});

export const columnParams = (row: MessageRow): Params => ({
  ...namedColumns(row),
  'position.speed': row.speedKmh,
  'position.direction': row.headingDeg,
  'position.altitude': row.altitudeM,
  'position.latitude': row.lat,
  'position.longitude': row.lon,
  'position.satellites': row.satellites,
});

/** `rows` oldest first, `params[i]` what was in force at `rows[i]`. */
export const inputsOf = (rows: MessageRow[], params: Params[]): Input[] =>
  rows.map((row, i) => ({
    at: row.at,
    params: { ...params[i], ...columnParams(row) },
    keys: row.keys === null ? null : new Set([...row.keys, ...ALWAYS]),
  }));
