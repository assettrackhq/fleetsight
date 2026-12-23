// Runs the actions firings wait on: the card, the letter, the push, the pop-up. Ingest only writes
// the rows, so a relay that is down slows this job and never a batch.
import { limits } from '../config/limits.js';
import { runFirings } from '../domain/alerts/index.js';
import { log } from '../infra/log.js';
import type { Job } from '../ports/index.js';

export const firingsJob: Job = {
  name: 'firings',
  every: limits.firings.every,
  run: async () => {
    const tries = await runFirings();
    if (tries) log.info({ tries }, 'firings');
  },
};
