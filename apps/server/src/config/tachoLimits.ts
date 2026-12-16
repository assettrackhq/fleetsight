// Tachograph files and their due dates. Part of the `limits` table, kept apart only for its length.

import { num } from './env.js';
import { HOUR_MS, MINUTE_MS, SECOND_MS } from './time.js';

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
    /// An export over this many files is refused with 413: each original is looked up on disk before
    /// the archive starts, and a year of a hundred-vehicle fleet with its drivers is well under it.
    exportFiles: num('FS_TACHO_EXPORT_FILES', 5000),
    /// A compliance reading over a longer period is refused with 400: every card file in it is
    /// parsed in memory on each ask, and a year is what a control looks back over.
    complianceDays: num('FS_TACHO_COMPLIANCE_DAYS', 366),
  },
  tachoSync: {
    /// The import sweep. A TachoSync download schedule runs daily at the most, so an hour keeps a
    /// file at most an hour behind its arrival there.
    every: num('FS_TACHOSYNC_SWEEP_MINUTES', 60) * MINUTE_MS,
    /// Each sweep asks again from this far before the last one. Whether TachoSync filters on the
    /// download time or on when it stored the file is not documented; the overlap covers a file
    /// stored late, and remote ids already seen are skipped.
    overlap: num('FS_TACHOSYNC_OVERLAP_HOURS', 48) * HOUR_MS,
    /// How far back the first sweep after linking reaches: TachoSync keeps files two years.
    backfillDays: num('FS_TACHOSYNC_BACKFILL_DAYS', 730),
    /// Remote files asked for a page. Every page is read, so this sets only the size of each call.
    pageSize: num('FS_TACHOSYNC_PAGE_SIZE', 100),
    /// A call answered 429, 5xx or not at all is tried this many times in all, the wait doubling.
    attempts: num('FS_TACHOSYNC_ATTEMPTS', 4),
    backoff: num('FS_TACHOSYNC_BACKOFF_SECONDS', 2) * SECOND_MS,
    /// One call that takes longer is abandoned and counts as a failed attempt.
    deadline: num('FS_TACHOSYNC_DEADLINE_SECONDS', 60) * SECOND_MS,
  },
};
