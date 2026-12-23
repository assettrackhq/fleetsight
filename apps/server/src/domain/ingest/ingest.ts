// One gateway batch applied to the database, then handed to the interval engine. Idempotent by
// key, so a redelivered batch after a restart changes nothing.

import type { IngestBatch } from '@routly/contract';
import { eq, inArray } from 'drizzle-orm';
import {
  feed,
  identLane,
  requestReplay,
  serially,
  toVehicleMessages,
  unitLane,
} from '../../adapters/engine/index.js';
import { columns, db } from '../../db/client.js';
import { batchQueue, media, sdRequest, type Vehicle, vehicle } from '../../db/schema.js';
import { failed } from '../../infra/log.js';
import { publish } from '../../infra/stream.js';
import { media as storage } from '../../ports/index.js';
import {
  cameraMoments,
  cameraRows,
  fireMoments,
  fireTransitions,
  type Moment,
} from '../alerts/index.js';
import { toUtc } from '../core/index.js';
import { noteProtocols } from '../fleet/index.js';
import { failedOnCamera, finishPull } from '../media/index.js';
import { readSettings } from '../settings/index.js';
import { writeLog } from './deviceLog.js';
import { engineInputs } from './engineInputs.js';
import { writeHealth, writeUsage } from './health.js';
import { writeEvents, writeMedia } from './ingestRows.js';
import { keepReadings } from './keptReadings.js';
import { stateAt } from './momentState.js';
import { unitsOf } from './owners.js';
import { type Written, writePositions } from './positions.js';
import { sanitize } from './sanitize.js';

export interface Applied {
  positions: number;
  events: number;
  media: number;
  unknownIdents: string[];
}

/**
 * What a batch still owes once its rows are committed. Written onto its queue row in that same
 * transaction, so a process that stops before paying it pays it on the next try instead of losing
 * it: that try finds every row already there and could not tell what was new.
 */
export interface Owed {
  refresh: ('units' | 'events')[];
  pulls: { requestId: string; mediaIds: string[]; sizeBytes: number }[];
  /// The camera's verdicts on card pulls (0x1206): 0 done, 1 failed, 2 cancelled.
  verdicts: { requestId: string; result: number }[];
  /// Each unit's earliest new fix: where a recompute starts when the feed itself was lost.
  replays: { vehicleId: string; from: string }[];
  /// The events stored and the camera reasons begun or cleared, for the alerts to match. Absent on
  /// a queue row written before alerts heard moments.
  moments?: Moment[];
  /// The units that took their protocol's sensors, whose whole history is recomputed with them as
  /// changeUnit asks. Absent on a queue row written before.
  learned?: string[];
}

/**
 * What the gateway is told, plus what the engine needs and the gateway has no use for: the
 * ident-to-vehicle map, which resolving twice would be a second query, and the fixes this call
 * stored with each unit's last fix before them.
 */
export type Ingested = Applied & {
  vehicleIdByIdent: Map<string, string>;
  written: Pick<Written, 'fresh' | 'prior' | 'added' | 'heardBefore'>;
  owed: Owed;
};

function verdictsOf(batch: IngestBatch): Owed['verdicts'] {
  const verdicts: Owed['verdicts'] = [];
  for (const u of batch.uploads ?? []) {
    const verdict = u as { requestId?: unknown; result?: unknown };
    if (typeof verdict.requestId === 'string' && typeof verdict.result === 'number')
      verdicts.push({ requestId: verdict.requestId, result: verdict.result });
  }
  return verdicts;
}

/** Stores the batch's rows, and with them, when `seq` names its queue row, what it owes. */
export async function apply(batch: IngestBatch, seq?: number): Promise<Ingested> {
  const idents = new Set<string>();
  for (const part of [
    batch.positions,
    batch.events,
    batch.media,
    batch.health,
    batch.usage,
    batch.log,
  ]) {
    for (const one of part ?? []) idents.add(one.ident);
  }
  const none: Owed = {
    refresh: [],
    pulls: [],
    verdicts: verdictsOf(batch),
    replays: [],
    moments: [],
  };
  if (idents.size === 0)
    return {
      positions: 0,
      events: 0,
      media: 0,
      unknownIdents: [],
      vehicleIdByIdent: new Map(),
      written: { fresh: [], prior: new Map(), added: [], heardBefore: new Map() },
      owed: none,
    };

  const known = new Map<string, string>();
  /// Each unit's row before the batch, which the camera reasons it begins or clears are read
  /// against: inside the ingest line, nothing else writes them in between.
  const camera = new Map<string, Vehicle>();
  for (const row of await db
    .select(columns(vehicle))
    .from(vehicle)
    .where(inArray(vehicle.ident, [...idents]))) {
    camera.set(row.id, row as Vehicle);
    known.set(row.ident, row.id);
  }

  const { retentionDays } = await readSettings();

  const { written, alarms, clips, owed } = await db.transaction(async (tx) => {
    const written = await writePositions(tx, batch.positions ?? []);
    const alarms = await writeEvents(tx, batch.events ?? [], known);
    const clips = await writeMedia(tx, batch.media ?? [], known, retentionDays);
    await writeHealth(tx, batch.health ?? []);
    await writeUsage(tx, batch.usage ?? []);
    await writeLog(tx, batch.log ?? [], known);
    const learned = await noteProtocols(tx, batch.log ?? [], known);
    /// Read against the rows before the batch: a fix brings a camera back online as a notice does,
    /// which is all a batch without notices can change. A notice is heard when it says; a reason
    /// without a time of its own clears with it.
    const offline = [...camera.values()].some(
      (r) => !r.connected && (r.lastActiveAt ?? r.lastSeenAt),
    );
    const moments =
      (batch.health?.length ?? 0) > 0 || offline
        ? cameraMoments(
            camera,
            [...(await cameraRows([...known.values()])).values()],
            (row) => row.cameraHealthAt ?? new Date(),
            (row, at) => (row.cameraHealthAt && row.cameraHealthAt > at ? row.cameraHealthAt : at),
          )
        : [];
    const owed: Owed = {
      ...none,
      /// Health is the camera's own state, which the unit list draws beside the position.
      refresh: [
        ...(written.count > 0 || (batch.health?.length ?? 0) > 0 ? (['units'] as const) : []),
        ...(alarms.count > 0 || clips.count > 0 ? (['events'] as const) : []),
      ],
      moments: [...alarms.moments, ...moments],
      pulls: [...clips.pulled].map(([requestId, got]) => ({ requestId, ...got })),
      replays: toVehicleMessages(written.fresh, known).flatMap((entry) => {
        const first = entry.messages[0];
        return first ? [{ vehicleId: entry.vehicleId, from: first.timestamp.toISOString() }] : [];
      }),
      learned,
    };
    if (seq !== undefined) await tx.update(batchQueue).set({ owed }).where(eq(batchQueue.seq, seq));
    return { written, alarms, clips, owed };
  });
  // The key is the gateway's word for which file to delete, and a batch that named a clip someone
  // keeps would otherwise take that clip's file with it: a key any row still points at stays.
  const kept = clips.thrownAway.length
    ? new Set(
        (
          await db
            .select({ key: media.storageKey })
            .from(media)
            .where(inArray(media.storageKey, clips.thrownAway))
        ).map((row) => row.key),
      )
    : new Set<string>();
  for (const key of clips.thrownAway) {
    if (kept.has(key)) continue;
    void storage()
      .remove(key)
      .catch((err: unknown) => failed('dropping a thrown-away file', err, { key }));
  }

  return {
    positions: written.count,
    events: alarms.count,
    media: clips.count,
    unknownIdents: [...idents].filter((i) => !known.has(i)),
    vehicleIdByIdent: known,
    written,
    owed,
  };
}

/**
 * Pays what a committed batch owes, short of the engine. After the commit, like the engine and for
 * the same reason: a screen told to look again before the rows are readable would read the batch
 * before this one. A process that stops between this and the queue row's delete pays it again, so
 * a notification may go out twice, which beats one never going out.
 */
async function settle(owed: Owed): Promise<void> {
  for (const pull of owed.pulls) await finishPull(pull.requestId, pull.mediaIds, pull.sizeBytes);
  for (const kind of owed.refresh) publish({ kind });
  for (const id of owed.learned ?? []) await requestReplay(id, new Date(0));
  for (const verdict of owed.verdicts) await failedOnCamera(verdict.requestId, verdict.result);
  await fireMoments(owed.moments ?? [], new Date(), stateAt, undefined, false);
}

async function replay(owed: Owed): Promise<void> {
  for (const unit of owed.replays) await requestReplay(unit.vehicleId, new Date(unit.from));
}

/**
 * Hands the fixes the batch added to the interval engine, which reads the rows `apply` has already
 * committed. It runs after that transaction, so an engine that fails leaves the stored fixes in place.
 * A redelivered fix is not among them, so the engine never counts the same road twice.
 */
async function feedEngine(
  { vehicleIdByIdent, written, owed }: Ingested,
  seq?: number,
): Promise<Moment[]> {
  const heard = toVehicleMessages(written.added, vehicleIdByIdent);
  const perVehicle = toVehicleMessages(written.fresh, vehicleIdByIdent);
  if (heard.length === 0) return [];
  let sensed: Moment[] = [];
  try {
    /// Every message, a fix or not, may carry a reading the unit shows.
    sensed = await keepReadings(heard, written.heardBefore, seq);
    if (perVehicle.length === 0) return sensed;
    const read = await engineInputs(perVehicle);
    /// Inside the try: a firing not written is written by the recompute, whose transitions carry
    /// the same ids, so none is lost and none doubled.
    await fireTransitions(await feed(read, written.prior), undefined, undefined, undefined, false);
  } catch (err) {
    /// The positions are stored and the next sweep recomputes the units from them, so a failed run
    /// must not answer the gateway with an error and have it resend a batch it delivered correctly.
    failed('engine failed', err);
    await replay(owed);
  }
  return sensed;
}

/// The lanes of the units a batch names and of the units that asked its pulls, plus the idents no
/// unit holds yet: those get the claim lane instead, so a claim cannot slip a unit in beside it.
/// An unknown request belongs to no unit, so it names none.
async function batchLanes(batch: IngestBatch): Promise<{ lanes: string[]; unknown: string[] }> {
  const idents = unitsOf(batch);
  const requests = (batch.uploads ?? [])
    .map((upload) => (upload as { requestId?: unknown }).requestId)
    .filter((id): id is string => typeof id === 'string');
  const lanes: string[] = [];
  const found = new Set<string>();
  if (idents.length)
    for (const row of await db
      .select({ id: vehicle.id, ident: vehicle.ident })
      .from(vehicle)
      .where(inArray(vehicle.ident, idents))) {
      found.add(row.ident);
      lanes.push(unitLane(row.id));
    }
  for (const row of await requestsOn(requests)) lanes.push(unitLane(row.id));
  const unknown = idents.filter((ident) => !found.has(ident));
  for (const ident of unknown) lanes.push(identLane(ident));
  return { lanes, unknown };
}

/// Whether any of these idents names a unit now: a claim that landed before the lanes were taken.
async function claimed(idents: string[]): Promise<boolean> {
  if (!idents.length) return false;
  const rows = await db
    .select({ id: vehicle.id })
    .from(vehicle)
    .where(inArray(vehicle.ident, idents));
  return rows.length > 0;
}

async function requestsOn(requests: string[]): Promise<{ id: string }[]> {
  return requests.length
    ? await db
        .select({ id: sdRequest.vehicleId })
        .from(sdRequest)
        .where(inArray(sdRequest.id, requests))
    : [];
}

/// What paying a stored batch touches: its recomputed, learned and heard units, and the units that
/// asked the pulls it finishes or fails.
async function owedLanes(owed: Owed): Promise<string[]> {
  const requests = [
    ...owed.pulls.map((pull) => pull.requestId),
    ...owed.verdicts.map((verdict) => verdict.requestId),
  ];
  const lanes = [
    ...owed.replays.map((unit) => unitLane(unit.vehicleId)),
    ...(owed.learned ?? []).map(unitLane),
    ...(owed.moments ?? []).map((moment) => unitLane(moment.vehicleId)),
    ...(await requestsOn(requests)).map((row) => unitLane(row.id)),
  ];
  return lanes;
}

/// What the gateway is told about its batch. The engine has run on it by the time this returns.
export async function ingestBatch(sent: IngestBatch, seq?: number): Promise<Applied> {
  const batch = await toUtc(sanitize(sent));
  for (;;) {
    const { lanes, unknown } = await batchLanes(batch);
    /// The write and the feed are one turn of every unit the batch touches: a sweep between them
    /// would recompute the unit from fixes the feed is about to hand over again, and two batches of
    /// one unit writing at once would each read the same last fix and reach the engine in the order
    /// they arrived. A claim holds the ident's lane, so none lands while this turn holds it; one that
    /// landed before the lanes were taken shows here and the batch asks again under the unit's lane.
    const ingested = await serially(lanes, async () => {
      if (await claimed(unknown)) return undefined;
      const written = await apply(batch, seq);
      await settle(written.owed);
      /// Outside the engine's try: a failure here fails the batch, whose queue row then holds these
      /// in its owed moments, and the repay fires them.
      await fireMoments(await feedEngine(written, seq), new Date(), stateAt, undefined, false);
      return written;
    });
    if (!ingested) continue;
    const { positions, events, media, unknownIdents } = ingested;
    return { positions, events, media, unknownIdents };
  }
}

/**
 * Pays what a batch stored on an earlier try still owes. The fixes that try would have fed are
 * already rows, so the engine gets a recompute from the first of them instead of a feed.
 */
export async function settleOwed(owed: Owed): Promise<void> {
  await serially(await owedLanes(owed), async () => {
    await settle(owed);
    await replay(owed);
  });
}
