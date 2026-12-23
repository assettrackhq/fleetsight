// Immediate replay limits. Part of the `limits` table, kept apart with the other split limit files.

import { num } from './env.js';

export const replayLimits = {
  /// Stored messages one unit may have from its recompute start (after reachBack) for the ask to
  /// run immediately; over this stays in its row for the sweep. Measured immediate runs: 50 msgs
  /// ~24 ms, 100 ~28, 250 ~33, 500 ~45, 1000 ~85; 250 keeps one unit near 33 ms.
  replayImmediateMessages: Math.max(1, num('FS_REPLAY_IMMEDIATE_MESSAGES', 250)),
  /// Messages one ingest batch's immediate recomputes may cover in total, summed over the
  /// heard and placed threads of each unit: 1000 is twenty units of fifty messages, and a 20-unit
  /// late hour measured a longest batch of 271 ms, under half a second. Units past this budget
  /// keep their rows for the sweep.
  replayImmediateBatchMessages: Math.max(1, num('FS_REPLAY_IMMEDIATE_BATCH_MESSAGES', 1000)),
};
