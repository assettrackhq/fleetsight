// One recompute turn of the heard thread: where it starts, and its next chunk of stored messages fed
// through `feedHeard`, fired and saved.
import { limits } from '../../config/limits.js';
import { db } from '../../db/client.js';
import type { AlertRow } from '../../db/schema.js';
import type { RunSettings } from '../../domain/settings/index.js';
import { alertSlug } from './alerts.js';
import { requestReplay } from './ask.js';
import { madeFrom, writingFrom } from './cuts.js';
import { driverFeeder } from './driverEvidence.js';
import { type Feeder, feederIn, type Pending, pendingReplays } from './feed.js';
import { feedHeard } from './heard.js';
import { storedMessages } from './heardReads.js';
import { type HeardPlan, planHeard } from './heardStart.js';
import { heardPair, judgedOf } from './judged.js';
import { heardRows } from './message.js';
import { dropThread, saved } from './replayStore.js';
import { judgeStored } from './storedJumps.js';
import { threadFeeder, unplaceJumps } from './thread.js';
import { gapMs } from './tripSettings.js';
import type { Unit } from './zoneMemory.js';

/// What a unit's turn of a recompute runs with: the alerts covering the unit, and those of them the
/// heard thread feeds.
export type Turn = {
  unit: Unit;
  floor: Date;
  now: Date;
  run: RunSettings;
  covering: Map<string, AlertRow[]>;
  heard: AlertRow[];
};

export const planHeardTurn = (turn: Turn, row: Pending, at: Date): Promise<HeardPlan> =>
  planHeard(turn.unit, turn.heard, at, turn.floor, row.heard?.cuts, turn.run);

/// Drops what the thread rewrites and answers the row with its first chunk's place in it. Run in a
/// transaction, as `beginPlaced` is.
export async function beginHeard(
  turn: Turn,
  row: Pending,
  plan: HeardPlan,
  dry?: Feeder,
): Promise<Pending> {
  const { unit, heard } = turn;
  const slugs = heard.map((one) => alertSlug(one.id));
  if (!dry) await dropThread(db, unit.id, plan.start, slugs, 'heard', plan.cuts);
  const next = plan.start.toISOString();
  const begun: Pending = {
    ...row,
    began: row.heardOnly ? next : (row.began ?? next),
    heard: {
      ...heardPair(row),
      next,
      after: false,
      givenUp: false,
      cuts: plan.cuts,
      from: undefined,
      held: undefined,
      heldUntil: undefined,
    },
  };
  if (!dry) await saved(unit.id, begun);
  return begun;
}

/// Feeds the heard thread's next chunk and answers the row for the next; nothing when no message is
/// left. `placedDone` says the placed thread has no fix left.
export async function feedHeardChunk(
  turn: Turn,
  pending: Pending,
  placedDone = false,
  dry?: Feeder,
): Promise<Pending | undefined> {
  const { unit, now, run, covering } = turn;
  const { id: vehicleId, ident, settings } = unit;
  const { heard } = pending;
  if (heard?.next === undefined) return undefined;
  const from = new Date(heard.next);
  const after = heard.after ?? false;
  const clock = new Date(Math.max(now.getTime(), Date.now()));
  const until = new Date(clock.getTime() + limits.units.fixAhead);
  const rows = await storedMessages.chunk(ident, from, after, limits.units.replayChunk, until);
  if (rows.length === 0) return undefined;
  const entry = {
    vehicleId,
    organizationId: vehicleId,
    messages: heardRows(rows).map((m) => ({ ...m, deviceId: vehicleId })),
  };
  const verdict = await judgeStored(ident, entry.messages, gapMs(settings));
  const heldAt = heard.held ? new Date(heard.held) : undefined;
  /// Heard without its place before the fix that confirms it was stored, so it is heard again.
  if (heldAt && verdict?.kept.some((one) => one.timestamp.getTime() === heldAt.getTime())) {
    if (dry)
      /// The dry row replays this held message once more, as the real row's ask makes it do.
      return {
        ...pending,
        heard: { ...heard, next: heldAt.toISOString(), after: false, held: undefined },
      };
    await requestReplay(vehicleId, heldAt, undefined, true);
    return (await pendingReplays([vehicleId])).get(vehicleId);
  }
  // Loaded here: the ingest and alerts modules feed the engine and read it through this adapter.
  const { engineInputs } = await import('../../domain/ingest/index.js');
  const { fireTransitions } = await import('../../domain/alerts/index.js');
  const [read] = await engineInputs(
    [entry],
    pending.ask ?? pending.from,
    undefined,
    undefined,
    covering,
    true,
  );
  const messages = unplaceJumps(read?.messages ?? [], verdict?.kept ?? []);
  const cursor = rows.at(-1)?.timestamp ?? heard.next;
  const further = !heard.reached || Date.parse(cursor) > Date.parse(heard.reached);
  const { cuts } = heard;
  const base =
    dry ??
    (await driverFeeder(
      feederIn(run),
      covering,
      new Map([[vehicleId, messages[0]?.timestamp ?? from]]),
    ));
  const feederOf = (slugs: Set<string>): Feeder => {
    const own = threadFeeder(base, (_id, slug) => slugs.has(slug), true);
    return cuts ? writingFrom(own, cuts) : own;
  };
  const row: Pending = {
    ...pending,
    /// With no fix left the placed cursor goes along: one left behind would send every late message
    /// of a unit without places back to where the recompute began.
    ...(placedDone && !pending.heardOnly ? { next: cursor, after: true } : {}),
    heard: {
      ...heard,
      next: cursor,
      after: true,
      held: verdict ? verdict.held : heard.held,
      reached: further ? cursor : heard.reached,
      failures: further ? undefined : heard.failures,
    },
  };
  if (dry) {
    await feedHeard(entry, messages, turn.heard, settings, feederOf);
    return row;
  }
  await db.transaction(async () => {
    const made = await feedHeard(entry, messages, turn.heard, settings, feederOf);
    await fireTransitions(
      cuts ? madeFrom(made, cuts) : made,
      now,
      undefined,
      judgedOf(pending, heard),
      undefined,
      undefined,
      run,
    );
    await saved(vehicleId, row);
  });
  return row;
}
