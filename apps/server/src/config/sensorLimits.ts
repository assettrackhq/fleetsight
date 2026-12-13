// Reading and setting up a unit's sensors. Part of the `limits` table, kept apart only for its
// length.

import { num } from './env.js';
import { DAY_MS } from './time.js';

export const sensorLimits = {
  /// Reading one unit's raw messages: how far back one ask reaches and how much it carries.
  sensors: {
    longestWindow: num('FS_SENSOR_WINDOW_DAYS', 31) * DAY_MS,
    /// A day of one unit is a few thousand messages; this keeps a stuck device from sending a million.
    messages: num('FS_SENSOR_MESSAGES', 5000),
    /// Units one fleet-wide latest read answers: one query each, so this bounds the work.
    units: num('FS_SENSOR_UNITS', 200),
    /// Points one sensor's chart is thinned to: more than a chart is wide is ink nobody can read.
    chartPoints: num('FS_SENSOR_CHART_POINTS', 1000),
    /// Messages one unthinned series (a CSV export) answers: a month of a chatty device stays in memory.
    exportPoints: num('FS_SENSOR_EXPORT_POINTS', 100_000),
    /// Every read evaluates every sensor of a unit on every message it loads.
    perUnit: num('FS_SENSORS_PER_UNIT', 64),
    /// A calibration sheet runs 10–100 rows and is read on every evaluation.
    tablePoints: num('FS_SENSOR_TABLE_POINTS', 128),
    /// Past a few words a value is a lookup table, not a state.
    intervals: num('FS_SENSOR_INTERVALS', 16),
  },
} as const;
