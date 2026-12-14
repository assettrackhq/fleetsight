// The engine's timer jobs over our database: recomputes, stale interval sweeps and silence
// detection.
import {
  ConnectivityMonitor,
  type ConnectivityResult,
  IntervalSweeper,
  type SweepResult,
} from 'fleet-telematics-engine';
import { jobContext, pendingReplays, runReplays, serially } from '../adapters/engine/index.js';
import { limits } from '../config/limits.js';
import { failed, log } from '../infra/log.js';
import type { Job } from '../ports/index.js';

/// Both jobs are stateless between runs, so they are built once here rather than per tick. The
/// sweeper leaves a unit with a recompute pending alone: its states stand at the recompute's cursor,
/// and closing what is open there would end a trip the next chunk continues.
const sweeper = new IntervalSweeper({
  ...jobContext,
  devices: {
    ...jobContext.devices,
    tracked: async () => {
      const all = await jobContext.devices.tracked();
      const pending = await pendingReplays(all.map((one) => one.deviceId));
      return all.filter((one) => !pending.has(one.deviceId));
    },
  },
});
const monitor = new ConnectivityMonitor(jobContext);

export async function runSweeps(
  now = new Date(),
): Promise<{ replayed: number; sweep: SweepResult; connectivity: ConnectivityResult }> {
  /// One at a time, and behind any batch the engine is still on: all three write the same units'
  /// states and intervals. The sweep stands a silence behind the clock, so a batch that is merely
  /// late still lands in the trip it belongs to rather than after a trip the sweep has closed.
  /// A recompute takes its own turns of the queue, a chunk each, so batches go between them. One that
  /// cannot even start must not stop the sweeps behind it: they close the trips of every other unit.
  const replayed = await runReplays(now).catch((err: unknown) => {
    failed('recomputes not run', err);
    return 0;
  });
  return serially(async () => {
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
