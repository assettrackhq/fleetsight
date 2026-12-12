// Cameras whose gateway stopped reporting them are no longer connected.
import { limits } from '../config/limits.js';
import { closeQuietConnections } from '../domain/fleet/index.js';
import { log } from '../infra/log.js';
import type { Job } from '../ports/index.js';

export const connectionJob: Job = {
  name: 'connection',
  every: limits.connection.sweepEvery,
  run: async () => {
    const closed = await closeQuietConnections();
    if (closed) log.info({ closed }, 'connection');
  },
};
