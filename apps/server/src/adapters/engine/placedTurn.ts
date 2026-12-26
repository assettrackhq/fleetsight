// One recompute turn of the placed thread: where it starts, and its next chunk of stored fixes fed,
// fired and saved.
import { rowsToMessages } from 'fleet-telematics-engine';
import { limits } from '../../config/limits.js';
import { db } from '../../db/client.js';
import { calcState } from '../../db/schema.js';
import { alertSlug, scopedAlert } from './alerts.js';
import { madeFrom, writingFrom } from './cuts.js';
import { type Feeder, feederIn, feedVehicle, lastFixBefore, type Pending } from './feed.js';
import { fixOf } from './fixJumps.js';
import type { Turn } from './heardTurn.js';
import { judgeJumps, saveHeldJumps } from './heldJumps.js';
import { storedFixes } from './jobContext.js';
import { judgedOf } from './judged.js';
import { type Plan, planStart } from './replayStart.js';
import { dropThread, saved } from './replayStore.js';
import { threadFeeder } from './thread.js';
import { gapMs } from './tripSettings.js';
import { ZONE_MEMORY } from './zoneMemory.js';

const slugsOf = ({ heard }: Turn) => new Set(heard.map((row) => alertSlug(row.id)));

export const planPlaced = (turn: Turn, row: Pending, at: Date): Promise<Plan> => {
  const slugs = slugsOf(turn);
  return planStart(turn.unit, at, turn.floor, row.cuts, turn.run, (slug) => !slugs.has(slug));
};

/// Drops what the thread rewrites and answers the row with its first chunk's place in it. Run in a
/// transaction: what was dropped is gone, so a chunk that fails after it resumes rather than starts
/// again.
export async function beginPlaced(
  turn: Turn,
  row: Pending,
  plan: Plan,
  dry?: Feeder,
): Promise<Pending> {
  const { unit } = turn;
  const { start, cuts, memory } = plan;
  const prior = (await lastFixBefore(unit.ident, start))?.at.toISOString() ?? null;
  const next = start.toISOString();
  if (!dry) {
    await dropThread(db, unit.id, start, [...slugsOf(turn)], 'placed', cuts);
    if (memory.last)
      await db.insert(calcState).values({ deviceKey: unit.id, name: ZONE_MEMORY, state: memory });
  }
  const begun: Pending = { ...row, next, after: false, held: false, prior, began: next, cuts };
  if (!dry) await saved(unit.id, begun);
  return begun;
}

/// Feeds the chunk the row points at and answers the row for the next; nothing when no fix is left.
/// Between chunks the last kept fix is the next one's prior, and a fix still held back for a jump is
/// read again at the head of the next, so the chunks keep and cut exactly what one pass would.
export async function feedPlaced(
  turn: Turn,
  pending: Pending,
  dry?: Feeder,
): Promise<Pending | undefined> {
  const { unit, now, run, covering } = turn;
  const { id: vehicleId, ident, settings } = unit;
  const { next = pending.from, after = false, held = false, prior: priorAt = null } = pending;
  const { cuts } = pending;
  const fixAt = async (at: string) => {
    const [stored] = rowsToMessages(await storedFixes.chunk(ident, new Date(at), false, 1));
    return stored && fixOf(stored);
  };
  const prior = priorAt ? await fixAt(priorAt) : undefined;
  const most = limits.units.replayChunk + (held ? 1 : 0);
  const rows = await storedFixes.chunk(ident, new Date(next), after, most);
  /// A held fix nothing follows is dropped, as one pass drops it; its carry stays for the live feed.
  if (rows.length <= (held ? 1 : 0)) return undefined;
  const entry = {
    vehicleId,
    organizationId: vehicleId,
    messages: rowsToMessages(rows).map((m) => ({ ...m, deviceId: vehicleId })),
  };

  // Loaded here: the ingest and alerts modules feed the engine and read it through this adapter.
  const { engineInputs } = await import('../../domain/ingest/index.js');
  const { fireTransitions } = await import('../../domain/alerts/index.js');
  /// Re-read every turn: a sensor edited while the recompute runs is what the later chunks read.
  const [read] = await engineInputs(
    [entry],
    pending.ask ?? pending.from,
    undefined,
    undefined,
    covering,
  );
  const messages = read?.messages ?? [];
  const clean = judgeJumps(messages, prior, gapMs(settings));
  const kept = clean.messages.at(-1);
  const carry = clean.held !== undefined;
  const cursor = clean.held
    ? clean.held.message.timestamp.toISOString()
    : (rows.at(-1)?.timestamp ?? next);
  const further = !pending.reached || Date.parse(cursor) > Date.parse(pending.reached);
  const slugs = slugsOf(turn);
  let thread = threadFeeder(dry ?? feederIn(run), (_id, slug) => !slugs.has(slug));
  if (!dry && [...covering.values()].some((rows) => rows.some(scopedAlert))) {
    const { driverFeeder } = await import('./driverEvidence.js');
    const scoped = await driverFeeder(
      feederIn(run),
      covering,
      new Map(
        [[unit.id, messages[0]?.timestamp]].filter((one): one is [string, Date] => Boolean(one[1])),
      ),
    );
    thread = threadFeeder(scoped, (_id, slug) => !slugs.has(slug));
  }
  const row: Pending = {
    ...pending,
    next: cursor,
    after: !carry,
    held: carry,
    prior: clean.held?.prior.at.toISOString() ?? kept?.timestamp.toISOString() ?? priorAt,
    reached: further ? cursor : pending.reached,
    failures: further ? undefined : pending.failures,
  };
  /// The engine writes its states and intervals through `db`, so a chunk that fails part way leaves
  /// nothing of itself and the row still points at its start: the next turn feeds it again. Its
  /// firings go with it: one already written by the live feed or an earlier turn has its key.
  /// A memory probe does the engine's work, but writes no interval, state, firing or cursor.
  if (dry) {
    await feedVehicle({ ...entry, messages }, prior, settings, thread);
    return row;
  }
  await db.transaction(async () => {
    const feeder = cuts ? writingFrom(thread, cuts) : thread;
    const made = await feedVehicle({ ...entry, messages }, prior, settings, feeder);
    await fireTransitions(
      cuts ? madeFrom(made, cuts) : made,
      now,
      undefined,
      judgedOf(pending),
      undefined,
      undefined,
      run,
    );
    /// The carry stands exactly while the row's `held` does, since the thread's begin drops it: a
    /// recompute may end, or be given up, after any chunk.
    if (carry || held) await saveHeldJumps([[vehicleId, clean.held]]);
    await saved(vehicleId, row);
  });
  return row;
}
