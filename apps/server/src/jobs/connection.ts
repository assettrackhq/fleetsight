// Cameras whose gateway stopped reporting them are no longer connected, which an alert on a camera
// going offline hears.
import { serially } from '../adapters/engine/index.js';
import { limits } from '../config/limits.js';
import { cameraMoments, fireMoments } from '../domain/alerts/index.js';
import { closeQuietConnections } from '../domain/fleet/index.js';
import { stateAt } from '../domain/ingest/index.js';
import { log } from '../infra/log.js';
import type { Job } from '../ports/index.js';

/// Inside the ingest line, so a batch that brings a unit back cannot read it online before this
/// closes it and leave its offline without an end.
export const connectionJob: Job = {
  name: 'connection',
  every: limits.connection.sweepEvery,
  run: () =>
    serially(async () => {
      const closed = await closeQuietConnections();
      if (closed.length === 0) return;
      log.info({ closed: closed.length }, 'connection');
      /// Silence is known only once the idle timeout and its grace have passed since it began.
      const quiet = limits.connection.sessionIdle + limits.connection.reportGrace;
      const moments = cameraMoments(
        new Map(closed.map((row) => [row.id, { ...row, connected: true }])),
        closed,
        () => new Date(),
        (_, at) => new Date(at.getTime() + quiet),
      );
      await fireMoments(moments, new Date(), stateAt);
    }),
};
