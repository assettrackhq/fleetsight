// The TachoSync import sweep; what one pass does is domain/tacho/sync.ts.
import { limits } from '../config/limits.js';
import { syncOnce } from '../domain/tacho/index.js';
import type { Job } from '../ports/index.js';

export const tachoSyncJob: Job = {
  name: 'tachosync',
  every: limits.tachoSync.every,
  run: () => syncOnce(),
};
