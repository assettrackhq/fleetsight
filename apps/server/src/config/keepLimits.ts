// How long what the install stores is kept, and what a deletion leaves. Part of the `limits` table,
// kept apart only for its length.

import { num } from './env.js';
import { MINUTE_MS, SECOND_MS } from './time.js';

export const keepLimits = {
  /// Throwing away what is older than the install keeps.
  retention: {
    mostDays: num('FS_RETENTION_MOST_DAYS', 3650),
    sweepEvery: num('FS_RETENTION_SWEEP_MINUTES', 60) * MINUTE_MS,
    /// Deleting in bites so a sweep never holds the one writable connection for long.
    batch: num('FS_RETENTION_BATCH', 500),
    /// How long failed deletes in one pass may cost before the pass stops trying the rest, so a
    /// hanging store cannot hold the retention sweep for hours.
    failedDeleteBudget: num('FS_RETENTION_FAILED_DELETE_SECONDS', 120) * SECOND_MS,
    /// A hold is a decision somebody has to live with, so it has an end even when it is far away.
    holdMostDays: num('FS_HOLD_MOST_DAYS', 3650),
    /// How long the audit log is kept. Longer than the clips it talks about: who looked at a clip
    /// is asked about after the clip itself is gone.
    auditDays: num('FS_AUDIT_DAYS', 730),
    /// An idempotency receipt answers a caller that lost its reply, which happens within minutes.
    /// Past this it is a row nobody will ever ask for again.
    receiptHours: num('FS_RECEIPT_HOURS', 48),
  },

  trash: {
    /// How long a deleted record can be restored before the sweep drops it for good.
    days: num('FS_TRASH_DAYS', 30),
    /// The most items one trash listing returns.
    listMax: 500,
  },

  audit: {
    /// A player fetches a clip in ranges and a card loads every camera's file, so looking at one
    /// thing is one row per person per this window, not one per request.
    viewMinutes: num('FS_AUDIT_VIEW_MINUTES', 30) * MINUTE_MS,
  },
};
