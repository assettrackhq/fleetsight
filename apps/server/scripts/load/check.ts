// The ingest replay is only a measurement when every batch it queued was applied and the queue is
// empty afterwards. `drainQueue()` holds a failed batch for its next try instead of throwing, so
// the load asks these two questions and refuses to report throughput for work that did not land.

export interface QueuedRow {
  seq: number;
  tries: number;
  failedAt: string | Date | null;
  error: string | null;
}

/// Throws unless every queued batch was applied and nothing is left behind.
export function assertIngestComplete(batches: number, applied: number, left: number): void {
  if (applied === batches && left === 0) return;
  throw new Error(
    `ingest incomplete: ${applied} of ${batches} batches applied, ${left} left in the queue`,
  );
}

/// The error for a batch the drain did not apply, naming what the queue holds for it.
export function batchFailure(batch: number, batches: number, rows: QueuedRow[]): Error {
  const held = rows
    .map((row) => {
      const state = row.failedAt ? 'set aside' : 'waiting to retry';
      return `seq ${row.seq} tries ${row.tries}, ${state}: ${row.error ?? 'no error recorded'}`;
    })
    .join('; ');
  return new Error(`batch ${batch} of ${batches} was not applied${held ? `; ${held}` : ''}`);
}
