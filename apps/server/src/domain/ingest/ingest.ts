// One gateway batch applied to the database, then handed to the interval engine. Idempotent by
// key, so a redelivered batch after a restart changes nothing.

import type { IngestBatch } from '@routly/contract';
import { inArray } from 'drizzle-orm';
import {
  alertsFor,
  isHeard,
  requestReplay,
  serially,
  unitLane,
} from '../../adapters/engine/index.js';
import { limits } from '../../config/limits.js';
import { DAY_MS } from '../../config/time.js';
import { columns, db } from '../../db/client.js';
import { type AlertRow, media, type Vehicle, vehicle } from '../../db/schema.js';
import { failed } from '../../infra/log.js';
import { publish } from '../../infra/stream.js';
import { media as storage } from '../../ports/index.js';
import { cameraMoments, cameraRows, fireMoments, type Moment } from '../alerts/index.js';
import { toUtc } from '../core/index.js';
import { noteProtocols } from '../fleet/index.js';
import { failedOnCamera, finishPull } from '../media/index.js';
import { type SensorDefs, sensorsOf } from '../sensors/index.js';
import { organizationIsLive, type RunSettings, readRunSettings } from '../settings/index.js';
import { writeLog } from './deviceLog.js';
import { feedEngine, forgetLateHeld, replayOwed } from './feedEngine.js';
import { writeHealth, writeUsage } from './health.js';
import { batchLanes, ownersNow, requestsOn, sameOwners } from './ingestLanes.js';
import { keepOwed, writeEvents, writeMedia } from './ingestRows.js';
import { stateAtWith } from './momentState.js';
import { DeletedOrganization } from './owners.js';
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
  /// Where a recompute of each unit starts when the feed itself was lost: `from` its earliest new
  /// fix, `heardFrom` the earliest new message its heard alerts take. A queue row written before the
  /// two were apart holds the earlier of them as `from`.
  replays: { vehicleId: string; from?: string; heardFrom?: string }[];
  /// The events stored and the camera reasons begun or cleared, for the alerts to match. Absent on
  /// a queue row written before alerts heard moments.
  moments?: Moment[];
  /// The units that took their protocol's sensors with messages already stored, whose whole history
  /// is recomputed with them as changeUnit asks. Absent on a queue row written before.
  learned?: string[];
}

/**
 * What the gateway is told, plus what the engine needs and the gateway has no use for: the
 * ident-to-vehicle map, which resolving twice would be a second query, and the fixes this call
 * stored with each unit's last fix before them.
 */
export type Ingested = Applied & {
  vehicleIdByIdent: Map<string, string>;
  written: Pick<Written, 'fresh' | 'prior' | 'added' | 'heardBefore' | 'storedBefore'>;
  owed: Owed;
  covering: Map<string, AlertRow[]>;
  /// The oldest moment the install still keeps messages for, or null when it keeps all.
  floor: Date | null;
  /// The live span memories a late alarm of this batch dropped.
  forgotten: string[];
};

function verdictsOf(batch: IngestBatch): Owed['verdicts'] {
  const verdicts: Owed['verdicts'] = [];
  for (const u of batch.uploads ?? []) {
    const verdict = u as { requestId?: unknown; result?: unknown };
    if (
      typeof verdict.requestId === 'string' &&
      typeof verdict.result === 'number' &&
      Number.isInteger(verdict.result)
    )
      verdicts.push({ requestId: verdict.requestId, result: verdict.result });
  }
  return verdicts;
}

/**
 * Stores the batch's rows, and with them, when `seq` names its queue row, what it owes. Throws
 * `DeletedOrganization`, with nothing stored, when that row's organisation is deleted by then.
 */
export async function apply(
  batch: IngestBatch,
  seq?: number,
  run?: RunSettings,
): Promise<Ingested> {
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
      written: {
        fresh: [],
        prior: new Map(),
        added: [],
        heardBefore: new Map(),
        storedBefore: new Map(),
      },
      owed: none,
      covering: new Map(),
      floor: null,
      forgotten: [],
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

  const { retentionDays } = run ?? (await readRunSettings());
  const now = new Date();
  const floor = retentionDays >= 1 ? new Date(now.getTime() - retentionDays * DAY_MS) : null;

  const { written, alarms, clips, owed, covering, forgotten } = await db.transaction(async (tx) => {
    const written = await writePositions(tx, batch.positions ?? [], floor);
    const newest = Date.now() + limits.units.fixAhead;
    const heardPositions = written.added.filter((p) => {
      const stamp = Date.parse(p.timestamp);
      return stamp <= newest && (!floor || stamp >= floor.getTime());
    });
    const unitIds = [
      ...new Set(
        [...written.added, ...written.fresh].flatMap((p) => {
          const id = known.get(p.ident);
          return id ? [id] : [];
        }),
      ),
    ];
    const covering = unitIds.length > 0 ? await alertsFor(unitIds) : new Map();
    const heardFirst = new Map<string, Date>();
    for (const p of heardPositions) {
      const id = known.get(p.ident);
      if (id && !heardFirst.has(id)) heardFirst.set(id, new Date(p.timestamp));
    }
    const fixedFirst = new Map<string, Date>();
    for (const p of written.fresh) {
      const id = known.get(p.ident);
      if (id && !fixedFirst.has(id)) fixedFirst.set(id, new Date(p.timestamp));
    }
    const replays: Owed['replays'] = [];
    for (const vehicleId of unitIds) {
      const heard = (covering.get(vehicleId) ?? []).some(isHeard);
      const from = fixedFirst.get(vehicleId)?.toISOString();
      const heardFrom = heard ? heardFirst.get(vehicleId)?.toISOString() : undefined;
      if (from || heardFrom)
        replays.push({ vehicleId, ...(from ? { from } : {}), ...(heardFrom ? { heardFrom } : {}) });
    }
    const alarms = await writeEvents(tx, batch.events ?? [], known);
    const clips = await writeMedia(tx, batch.media ?? [], known, retentionDays);
    await writeHealth(tx, batch.health ?? []);
    await writeUsage(tx, batch.usage ?? []);
    await writeLog(tx, batch.log ?? [], known);
    const firstHeard = new Set(
      written.added.map((p) => p.ident).filter((ident) => !written.storedBefore.has(ident)),
    );
    const learned = await noteProtocols(tx, batch.log ?? [], known, firstHeard);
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
      replays,
      learned,
    };
    if (seq !== undefined) await keepOwed(tx, seq, owed);
    const forgotten = forgetLateHeld(written.added, known);
    return { written, alarms, clips, owed, covering, forgotten };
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
    covering,
    floor,
    forgotten,
  };
}

/**
 * Pays what a committed batch owes, short of the engine. After the commit, like the engine and for
 * the same reason: a screen told to look again before the rows are readable would read the batch
 * before this one. A process that stops between this and the queue row's delete pays it again, so
 * a notification may go out twice, which beats one never going out.
 */
async function settle(owed: Owed, run: RunSettings, sensors: SensorDefs): Promise<void> {
  for (const pull of owed.pulls) await finishPull(pull.requestId, pull.mediaIds, pull.sizeBytes);
  for (const kind of owed.refresh) publish({ kind });
  for (const id of owed.learned ?? []) await requestReplay(id, new Date(0));
  for (const verdict of owed.verdicts) await failedOnCamera(verdict.requestId, verdict.result);
  await fireMoments(owed.moments ?? [], new Date(), stateAtWith(sensors), undefined, false, run);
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
  const nothing: Applied = { positions: 0, events: 0, media: 0, unknownIdents: [] };
  const batch = await toUtc(sanitize(sent));
  for (;;) {
    const { lanes, owners } = await batchLanes(batch);
    /// The write and the feed are one turn of every unit the batch touches: a sweep between them
    /// would recompute the unit from fixes the feed is about to hand over again, and two batches of
    /// one unit writing at once would each read the same last fix and reach the engine in the order
    /// they arrived. Claims, rekeys, restores and removals hold the same ident and unit lanes, so
    /// ownership cannot change while this turn holds them; one that changed before they were taken
    /// shows here and the batch asks again with the lanes of its new owners.
    const ingested = await serially(lanes, async () => {
      /// Asked inside the turn: the organisation can be deleted while the batch waits for it.
      if (!(await organizationIsLive())) return nothing;
      if (!sameOwners(owners, await ownersNow([...owners.keys()]))) return undefined;
      const run = await readRunSettings();
      const written = await apply(batch, seq, run);
      const sensors = await sensorsOf([...new Set(written.vehicleIdByIdent.values())]);
      await settle(written.owed, run, sensors);
      /// Outside the engine's try: a failure here fails the batch, whose queue row then holds these
      /// in its owed moments, and the repay fires them.
      const moments = await feedEngine(written, seq, run, sensors);
      await fireMoments(moments, new Date(), stateAtWith(sensors), undefined, false, run);
      return written;
    }).catch((err: unknown) => {
      if (err instanceof DeletedOrganization) return nothing;
      throw err;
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
    if (!(await organizationIsLive())) return;
    const run = await readRunSettings();
    const units = [...new Set((owed.moments ?? []).map((one) => one.vehicleId))];
    const sensors = await sensorsOf(units);
    await settle(owed, run, sensors);
    await replayOwed(owed);
  });
}
