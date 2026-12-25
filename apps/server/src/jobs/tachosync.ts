// The TachoSync import sweep; what one pass does is domain/tacho/sync.ts.
import { limits } from '../config/limits.js';
import { startSync, TACHO_SYNC_JOB } from '../domain/tacho/index.js';
import type { Job } from '../ports/index.js';

/// Starts the passes and does not wait for them: a first import takes hours, and a sweep still
/// running would hold back the other organisations and the next sweep.
export const tachoSyncJob: Job = {
  name: TACHO_SYNC_JOB,
  every: limits.tachoSync.every,
  run: () => startSync(),
};
