// Tachograph files and their due dates. Part of the `limits` table, kept apart only for its length.

import { num } from './env.js';
import { HOUR_MS } from './time.js';

export const tachoLimits = {
  tacho: {
    /// Refused with 413 above this: a year of VU download with detailed speed is a few MB, a card ~30 KB.
    fileBytes: num('FS_TACHO_FILE_MB', 16) * 1024 * 1024,
    /// A due date this close is "soon" and gets its reminder: a week leaves a driver who is on the
    /// road all week one return to the depot to download at.
    dueWarnDays: num('FS_TACHO_DUE_WARN_DAYS', 7),
    /// The reminder sweep. Due dates move by whole days, so once a day is enough, and a reminder is
    /// sent once per due date whatever the sweep's pace.
    dueSweepEvery: num('FS_TACHO_DUE_SWEEP_HOURS', 24) * HOUR_MS,
  },
};
