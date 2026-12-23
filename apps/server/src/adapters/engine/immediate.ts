// A short waiting recompute run inside the ingest turn that asked for it, so a heard row does not
// wait for the sweep and its live feed cannot run over a state missing held messages.
import { eq } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { db } from '../../db/client.js';
import { vehicle } from '../../db/schema.js';
import { failed } from '../../infra/log.js';
import { alertSlug, alertsFor, isHeard } from './alerts.js';
import { pendingReplays } from './feed.js';
import { silenceOf } from './heard.js';
import { storedFixes, storedMessages } from './jobContext.js';
import { stepReplay } from './replay.js';
import { recomputeStart, retentionFloor } from './replayStore.js';
import { forgetReplaySpans } from './spans.js';
import { gapMs, stillMs, tripSettingsOf } from './tripSettings.js';

/// Runs a short waiting recompute inside the engine turn that asked for it, within `budget`
/// messages shared over the batch. It checks before beginning that each active thread's stored
/// messages from its own start after reachBack fit in `replayImmediateMessages` and in the remaining
/// batch budget; a thread that was given up is not measured or run. Any other row stays untouched
/// for the sweep. Every turn runs in one transaction, so a failure rolls the whole attempt back and
/// leaves the row as it was. Answers messages charged and whether done.
export async function replayImmediate(
  vehicleId: string,
  now: Date,
  budget = limits.units.replayImmediateBatchMessages,
): Promise<{ used: number; finished: boolean }> {
  if (budget <= 0) return { used: 0, finished: false };
  const pending = (await pendingReplays([vehicleId])).get(vehicleId);
  if (!pending || pending.began || pending.next !== undefined || pending.heard?.next !== undefined)
    return { used: 0, finished: false };
  const unit = (
    await db
      .select({ ident: vehicle.ident, trip: vehicle.trip })
      .from(vehicle)
      .where(eq(vehicle.id, vehicleId))
  )[0];
  if (!unit?.ident) return { used: 0, finished: false };
  const settings = tripSettingsOf(unit);
  const covering = await alertsFor([vehicleId]);
  const heardRowsOf = (covering.get(vehicleId) ?? []).filter(isHeard);
  if (heardRowsOf.length === 0) return { used: 0, finished: false };
  const gap = gapMs(settings);
  const still = Math.max(stillMs(settings), gap);
  const silences = new Map(heardRowsOf.map((row) => [alertSlug(row.id), silenceOf(row, gap)]));
  const heardOnly = pending.heardOnly === true;
  const placedActive = !heardOnly && pending.givenUp !== true;
  const heardActive = pending.heard?.givenUp !== true;
  if (!placedActive && !heardActive) return { used: 0, finished: false };
  const floor = await retentionFloor(now);
  const most = limits.units.replayImmediateMessages;
  const clock = new Date(Math.max(now.getTime(), Date.now()));
  const until = new Date(clock.getTime() + limits.units.fixAhead);
  let heardCount = 0;
  if (heardActive) {
    const heardStart = await recomputeStart(
      vehicleId,
      pending.heard?.from ?? pending.from,
      floor,
      still,
      'heard',
      silences,
    );
    const heardRows = await storedMessages.chunk(unit.ident, heardStart, false, most + 1, until);
    if (heardRows.length > most) return { used: 0, finished: false };
    heardCount = heardRows.length;
  }
  let placedCount = 0;
  if (placedActive) {
    const placedStart = await recomputeStart(
      vehicleId,
      pending.from,
      floor,
      stillMs(settings),
      'placed',
      silences,
    );
    const placedRows = await storedFixes.chunk(unit.ident, placedStart, false, most + 1);
    if (placedRows.length > most) return { used: 0, finished: false };
    placedCount = placedRows.length;
  }
  const chunk = limits.units.replayChunk;
  const turns = Math.ceil(placedCount / chunk) + Math.ceil(heardCount / chunk) + 1;
  const cost = heardCount + placedCount;
  if (budget < cost) return { used: 0, finished: false };
  let finished = false;
  try {
    await db.transaction(async () => {
      for (let count = 0; count < turns; count += 1) {
        const turn: { ask?: string; thread?: 'placed' | 'heard' } = {};
        if (!(await stepReplay(vehicleId, floor, turn, now))) {
          finished = true;
          return;
        }
      }
      throw new Error('immediate recompute did not finish within its planned turns');
    });
  } catch (err) {
    forgetReplaySpans(vehicleId);
    failed('immediate recompute of a unit', err, { vehicleId });
    return { used: 0, finished: false };
  }
  return finished ? { used: cost, finished: true } : { used: 0, finished: false };
}
