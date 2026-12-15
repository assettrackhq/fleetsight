// Runs the actions firings wait on: the card, the letter, the push, the pop-up. Ingest only writes
// the rows, so a relay that is down slows this job and never a batch.
import { limits } from '../config/limits.js';
import { runFirings } from '../domain/alerts/index.js';
import { log } from '../infra/log.js';
import type { Job } from '../ports/index.js';
import { deliver } from './notify.js';

export const firingsJob: Job = {
  name: 'firings',
  every: limits.firings.every,
  run: async () => {
    const tries = await runFirings();
    if (!tries) return;
    log.info({ tries }, 'firings');
    /// A card a task put on the board is news to whoever asked for urgent letters now, not at the
    /// letters' next sweep; a run that made none writes nothing new.
    await deliver(['urgent']);
  },
};
