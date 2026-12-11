import { limits } from '../config/limits.js';
import { dispatchPulls } from '../domain/media/index.js';
import { log } from '../infra/log.js';
import type { Job } from '../ports/index.js';

export const dispatchJob: Job = {
  name: 'sd dispatch',
  every: limits.footage.dispatchEvery,
  run: async () => {
    const done = await dispatchPulls();
    if (done.told || done.failed) log.info(done, 'sd');
  },
};
