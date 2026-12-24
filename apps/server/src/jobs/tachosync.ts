// The TachoSync import sweep; what one pass does is domain/tacho/sync.ts.
import { limits } from '../config/limits.js';
import { syncOnce, TACHO_SYNC_JOB } from '../domain/tacho/index.js';
import type { Job } from '../ports/index.js';

export const tachoSyncJob: Job = {
  name: TACHO_SYNC_JOB,
  every: limits.tachoSync.every,
  run: () => syncOnce(),
};
