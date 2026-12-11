// The engine's timer jobs over our database: recomputes, stale interval sweeps and silence
// detection.
import {
  ConnectivityMonitor,
  type ConnectivityResult,
  IntervalSweeper,
  type SweepResult,
} from 'fleet-telematics-engine';
import { jobContext, runReplays, serially } from '../adapters/engine/index.js';
import { limits } from '../config/limits.js';
import { failed, log } from '../infra/log.js';
import type { Job } from '../ports/index.js';

/// Both jobs are stateless between runs, so they are built once here rather than per tick.
const sweeper = new IntervalSweeper(jobContext);
const monitor = new ConnectivityMonitor(jobContext);

export function runSweeps(
  now = new Date(),
): Promise<{ replayed: number; sweep: SweepResult; connectivity: ConnectivityResult }> {
  /// One at a time, and behind any batch the engine is still on: all three write the same units'
  /// states and intervals. The sweep stands a silence behind the clock, so a batch that is merely
  /// late still lands in the trip it belongs to rather than after a trip the sweep has closed.
  return serially(async () => {
    /// A recompute that cannot even start must not stop the sweeps behind it: they are what closes
    /// the trips of every other unit.
    const replayed = await runReplays(now).catch((err: unknown) => {
      failed('recomputes not run', err);
      return 0;
    });
    const sweep = await sweeper.sweep(new Date(now.getTime() - limits.units.silenceEnds));
    const connectivity = await monitor.run(now);
    return { replayed, sweep, connectivity };
  });
}

export const intervalJob: Job = {
  name: 'intervals',
  every: limits.units.sweepEvery,
  run: async () => {
    const done = await runSweeps();
    /// The engine reports silence intervals closed as `closed`; both names mean rows written.
    if (done.replayed || done.sweep.intervalsWritten || done.connectivity.closed) {
      log.info(done, 'intervals');
    }
  },
};
