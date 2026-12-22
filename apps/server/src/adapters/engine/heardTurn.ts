// One recompute turn of the heard thread: read its next stored chunk, feed it through `feedHeard`,
// fire its transitions and save the row's next heard cursor.
import { limits } from '../../config/limits.js';
import { db } from '../../db/client.js';
import type { AlertRow } from '../../db/schema.js';
import { DB_FEEDER, type HeardState, lastFixBefore, type Pending } from './feed.js';
import { feedHeard, type HeardRow } from './heard.js';
import { lastMessageBefore, storedMessages } from './jobContext.js';
import { judgedOf } from './judged.js';
import type { Transition } from './message.js';
import { heardRows } from './message.js';
import { saved } from './replayStore.js';
import { threadFeeder, unplaceJumps } from './thread.js';
import { gapMs, type TripSettings } from './tripSettings.js';

/// The REPLAY row a heard-only recompute saves.
export function heardOnlyState(
  pending: Pick<Pending, 'from' | 'ask'>,
  state: Pick<Pending, 'began' | 'live' | 'liveFrom' | 'unheard'> & { heard: HeardState },
): Pending {
  return {
    from: pending.from,
    ask: pending.ask,
    heardOnly: true,
    began: state.began,
    live: state.live,
    liveFrom: state.liveFrom,
    unheard: state.unheard,
    heard: state.heard,
  };
}

export type HeardTurn = {
  vehicleId: string;
  ident: string;
  settings: TripSettings;
  covering: Map<string, AlertRow[]>;
  heardRowsOf: HeardRow[];
  heardOnly: boolean;
  now: Date;
  pending: Pending;
  heard: HeardState;
  next: string | undefined;
  after: boolean;
  held: boolean;
  priorAt: string | null;
  placedDone: boolean;
  placedGone: boolean;
  began: string | undefined;
  live: string | undefined;
  liveFrom: string | undefined;
  unheard: Pending['unheard'];
};

/// Feeds the heard thread's next chunk and saves its cursor; false when there is no chunk to read.
export async function stepHeard(turn: HeardTurn): Promise<boolean> {
  const {
    vehicleId,
    ident,
    settings,
    covering,
    heardRowsOf,
    heardOnly,
    now,
    pending,
    heard,
    next,
    after,
    held,
    priorAt,
    placedDone,
    placedGone,
    began,
    live,
    liveFrom,
    unheard,
  } = turn;
  if (heard.next === undefined) return false;
  const hfrom = new Date(heard.next);
  const hafter = heard.after ?? false;
  const clock = new Date(Math.max(now.getTime(), Date.now()));
  const until = new Date(clock.getTime() + limits.units.fixAhead);
  const rows = await storedMessages.chunk(ident, hfrom, hafter, limits.units.replayChunk, until);
  if (rows.length === 0) return false;
  const entry = {
    vehicleId,
    organizationId: vehicleId,
    messages: heardRows(rows).map((m) => ({ ...m, deviceId: vehicleId })),
  };
  const { engineInputs } = await import('../../domain/ingest/index.js');
  const { fireTransitions } = await import('../../domain/alerts/index.js');
  const read =
    (await engineInputs([entry], pending.ask ?? pending.from, undefined, covering, true))[0]
      ?.messages ?? [];
  const fixBefore = await lastFixBefore(ident, hafter ? new Date(hfrom.getTime() + 1) : hfrom);
  const messages = unplaceJumps(read, fixBefore, gapMs(settings));
  const cursor = rows.at(-1)?.timestamp ?? heard.next;
  const further = !heard.reached || Date.parse(cursor) > Date.parse(heard.reached);
  const previous = await lastMessageBefore(ident, hfrom, hafter);
  const prior = previous ? { at: previous, lat: 0, lon: 0 } : undefined;
  const nextHeard: HeardState = {
    ...heard,
    next: cursor,
    after: true,
    reached: further ? cursor : heard.reached,
    failures: further ? undefined : heard.failures,
  };
  await db.transaction(async () => {
    const heardFeeds: Transition[] = await feedHeard(
      entry,
      messages,
      heardRowsOf,
      prior,
      settings,
      (slugs) => threadFeeder(DB_FEEDER, (_id, slug) => slugs.has(slug), true),
    );
    await fireTransitions(
      heardFeeds,
      now,
      undefined,
      judgedOf({
        ...pending,
        began,
        live: heard.live,
        liveFrom: heard.liveFrom,
      }),
    );
    await saved(
      vehicleId,
      heardOnly
        ? heardOnlyState(pending, { began, live, liveFrom, unheard, heard: nextHeard })
        : {
            from: pending.from,
            ask: pending.ask,
            /// With no fix left the placed cursor goes along: one left behind would send
            /// every late message of a unit without places back to where the recompute began.
            ...(placedDone ? { next: cursor, after: true } : { next, after }),
            held,
            prior: priorAt,
            reached: pending.reached,
            failures: pending.failures,
            began,
            live,
            liveFrom,
            unheard,
            ...(placedGone ? { givenUp: true } : {}),
            heard: nextHeard,
          },
    );
  });
  return true;
}
