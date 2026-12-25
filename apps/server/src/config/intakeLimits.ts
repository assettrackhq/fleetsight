import { num } from './env.js';
import { SECOND_MS } from './time.js';

/// The queue between a gateway's batch and the engine.
export const intakeLimits = {
  intake: {
    /// A batch is applied as soon as it is queued; this tick only picks up what a restart or a
    /// failed try left behind.
    every: num('FS_INTAKE_EVERY_SECONDS', 10) * SECOND_MS,
    /// A batch that fails this often is set aside. With the waits doubling up to `longestWait`,
    /// twelve tries span about an hour: a database away that long is an outage, not a bad batch.
    mostTries: num('FS_INTAKE_MOST_TRIES', 12),
    longestWait: num('FS_INTAKE_LONGEST_WAIT_SECONDS', 600) * SECOND_MS,
    /// Protects the server: how many rows of the queue the job reads at a time. It reads on until its
    /// free places are filled or the queue ends.
    scan: Math.max(1, Math.trunc(num('FS_INTAKE_SCAN', 200))),
    /// Protects the server: four batches use at most four of the default ten pooled connections,
    /// leaving six for requests. More may be faster only while the database has connections spare.
    atOnce: Math.max(1, Math.trunc(num('FS_INTAKE_AT_ONCE', 4))),
  },
};
