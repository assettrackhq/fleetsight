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
    /// Units one fleet-wide latest read answers: each has its sensors evaluated, so this bounds the work.
    units: num('FS_SENSOR_UNITS', 200),
    /// Points one sensor's chart is thinned to: more than a chart is wide is ink nobody can read.
    chartPoints: num('FS_SENSOR_CHART_POINTS', 1000),
    /// Messages one unthinned series (a CSV export) answers: a month of a chatty device stays in memory.
    exportPoints: num('FS_SENSOR_EXPORT_POINTS', 100_000),
    /// Every read evaluates every sensor of a unit on every message it loads.
    perUnit: num('FS_SENSORS_PER_UNIT', 64),
    /// Formulas one template entry carries, each a sensor on every unit that follows it: a seat per
    /// seatbelt or a lens per channel is a handful, and each counts against `perUnit` on every unit.
    templateFormulas: num('FS_TEMPLATE_FORMULAS', 16),
    /// A calibration sheet runs 10–100 rows and is read on every evaluation.
    tablePoints: num('FS_SENSOR_TABLE_POINTS', 128),
    /// Past a few words a value is a lookup table, not a state.
    intervals: num('FS_SENSOR_INTERVALS', 16),
    /// How many messages per unit the first page of a latest read takes, so a poll stays cheap when
    /// every sensor resolves in the newest messages; each later page reads ten times more. It never
    /// limits how far back a value is found.
    latestPage: num('FS_SENSOR_LATEST_PAGE', 2),
    /// The most messages per unit one look-back page holds in memory: pages stop growing here and
    /// keep this size until the unit's history runs out. It bounds memory per step and is never a
    /// depth limit.
    lookBackPageMost: num('FS_SENSOR_LOOKBACK_PAGE_MOST', 20_000),
    /// Points one preview of a draft sensor answers: the editor previews on every change. It bounds
    /// the points, not the work: an exact start may seed from, or replay, the history before them.
    previewMessages: num('FS_SENSOR_PREVIEW_MESSAGES', 20),
    /// Messages one chart series evaluates, those without a fix counted: every message of the window
    /// is evaluated in memory before it is thinned, and a window holding more is refused with a
    /// message saying to narrow it, never thinned first. The export cap above counts every message
    /// too, though only those with a fix become points.
    evaluateMessages: num('FS_SENSOR_EVALUATE_MESSAGES', 100_000),
  },
} as const;
