// Cameras whose gateway stopped reporting them are no longer connected, which an alert on a camera
// going offline hears; one open on a unit that has no camera any more ends here.
import { ALL, serially } from '../adapters/engine/index.js';
import { limits } from '../config/limits.js';
import { db } from '../db/client.js';
import { cameraless, cameraMoments, fireMoments } from '../domain/alerts/index.js';
import { closeQuietConnections } from '../domain/fleet/index.js';
import { stateAtWith } from '../domain/ingest/index.js';
import { sensorsOf } from '../domain/sensors/index.js';
import { readRunSettings } from '../domain/settings/index.js';
import { log } from '../infra/log.js';
import type { Job } from '../ports/index.js';

/// Inside the ingest line, so a batch that brings a unit back cannot read it online before this
/// closes it and leave its offline without an end.
export const connectionJob: Job = {
  name: 'connection',
  every: limits.connection.sweepEvery,
  run: () =>
    /// One transaction: a unit closed with its offline unfired is never closed again, so a failed
    /// firing takes the close back with it and the next sweep tries both.
    serially(ALL, () =>
      db.transaction(async () => {
        const now = new Date();
        const closed = await closeQuietConnections();
        /// Silence is known only once the idle timeout and its grace have passed since it began.
        const quiet = limits.connection.sessionIdle + limits.connection.reportGrace;
        const moments = [
          ...cameraMoments(
            new Map(closed.map((row) => [row.id, { ...row, connected: true }])),
            closed,
            () => now,
            (_, at) => new Date(at.getTime() + quiet),
          ),
          ...(await cameraless(now)),
        ];
        if (closed.length > 0) log.info({ closed: closed.length }, 'connection');
        if (moments.length === 0) return;
        const run = await readRunSettings();
        const sensors = await sensorsOf([...new Set(moments.map((one) => one.vehicleId))]);
        await fireMoments(moments, new Date(), stateAtWith(sensors), undefined, undefined, run);
      }),
    ),
};
