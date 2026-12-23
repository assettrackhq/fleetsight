// A short waiting recompute run inside the ingest turn that asked for it, so a heard row does not
// wait for the sweep and its live feed cannot run over a state missing held messages.
import { and, eq, sql } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { db } from '../../db/client.js';
import { calcState, vehicle } from '../../db/schema.js';
import { failed } from '../../infra/log.js';
import { alertSlug, alertsFor, isHeard } from './alerts.js';
import { type Pending, pendingReplays, REPLAY } from './feed.js';
import { silenceOf } from './heard.js';
import { storedFixes, storedMessages } from './jobContext.js';
import { stepReplay } from './replay.js';
import { recomputeStart, retentionFloor } from './replayStore.js';
import { forgetReplaySpans } from './spans.js';
import { gapMs, stillMs, tripSettingsOf } from './tripSettings.js';

/// Runs a short waiting recompute inside the engine turn that asked for it, within `budget`
/// messages shared over the batch. It checks before beginning that each active thread's stored
/// messages from its own start after reachBack fit in `replayImmediateMessages` and in the remaining
/// batch budget; a thread that was given up is not measured or run. A thread over the message
/// limit is marked on the row against its ask, so it waits for the sweep until a new ask, and rows
/// read are charged also when refused or failed. Any other row stays untouched for the sweep. Every
/// turn runs in one transaction, so a failure rolls the whole attempt back and leaves the row as it
/// was. Answers messages charged and whether done.
export async function replayImmediate(
  vehicleId: string,
  now: Date,
  budget = limits.units.replayImmediateBatchMessages,
): Promise<{ used: number; finished: boolean }> {
  if (budget <= 0) return { used: 0, finished: false };
  const pending = (await pendingReplays([vehicleId])).get(vehicleId);
  if (!pending || pending.began || pending.next !== undefined || pending.heard?.next !== undefined)
    return { used: 0, finished: false };
  const ask = pending.ask ?? pending.from;
  if (pending.tooLong === ask) return { used: 0, finished: false };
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
  let used = 0;
  let heardCount = 0;
  let placedCount = 0;
  let cost = 0;
  let turns = 0;
  try {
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
      used += heardRows.length;
      if (heardRows.length > most) {
        await markTooLong(vehicleId, pending, ask);
        return { used, finished: false };
      }
      heardCount = heardRows.length;
    }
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
      used += placedRows.length;
      if (placedRows.length > most) {
        await markTooLong(vehicleId, pending, ask);
        return { used, finished: false };
      }
      placedCount = placedRows.length;
    }
    const chunk = limits.units.replayChunk;
    turns = Math.ceil(placedCount / chunk) + Math.ceil(heardCount / chunk) + 1;
    cost = heardCount + placedCount;
    if (budget < cost) return { used: cost, finished: false };
    let finished = false;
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
    return finished ? { used: cost, finished: true } : { used, finished: false };
  } catch (err) {
    forgetReplaySpans(vehicleId);
    failed('immediate recompute of a unit', err, { vehicleId });
    return { used: Math.max(used, cost), finished: false };
  }
}

async function markTooLong(vehicleId: string, pending: Pending, ask: string): Promise<void> {
  const same =
    pending.ask !== undefined
      ? sql`${calcState.state}->>'ask' = ${pending.ask}`
      : sql`${calcState.state}->>'ask' is null and ${calcState.state}->>'from' = ${pending.from}`;
  await db
    .update(calcState)
    .set({ state: sql`jsonb_set(${calcState.state}, '{tooLong}', to_jsonb(${ask}::text))` })
    .where(and(eq(calcState.deviceKey, vehicleId), eq(calcState.name, REPLAY), same));
}
