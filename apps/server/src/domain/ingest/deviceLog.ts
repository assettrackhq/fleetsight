// The gateway's log of a camera's sessions and commands, written inside `apply`'s transaction.
import { limits } from '../../config/limits.js';
import { deviceLog } from '../../db/schema.js';
import { newId } from '../../infra/id.js';
import type { Tx } from '../fleet/index.js';
import { ms, type Part } from './ingestRows.js';

/// A camera nobody has fitted to a unit has no log to keep, so its lines are skipped.
export async function writeLog(
  tx: Tx,
  log: Part<'log'>,
  known: Map<string, string>,
): Promise<void> {
  const now = Date.now();
  const receivedAt = new Date(now);
  const rows = log.flatMap((l) => {
    const vehicleId = known.get(l.ident);
    if (!vehicleId) return [];
    return [
      {
        id: newId(),
        vehicleId,
        /// A gateway clock ahead of ours would otherwise put the line above everything said later.
        // shortcut: such a line delivered twice is stored twice (its clamped time differs), which is
        // rare enough until a gateway runs ahead for good; then key it by the gateway's own time.
        at: new Date(Math.min(ms(l.at).getTime(), now)),
        event: l.event,
        reason: l.reason ?? null,
        detail: l.detail ?? null,
        command: l.command ?? null,
        rttMs: l.rttMs ?? null,
        receivedAt,
      },
    ];
  });
  for (let from = 0; from < rows.length; from += limits.ingest.rowsPerInsert)
    await tx
      .insert(deviceLog)
      .values(rows.slice(from, from + limits.ingest.rowsPerInsert))
      .onConflictDoNothing();
}
