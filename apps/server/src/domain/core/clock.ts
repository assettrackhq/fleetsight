// A camera's clock is set to where it was installed, and every time it sends is that wall clock
// with no zone on it. Each camera's offset is learned from its own live reports, so this install
// stores and shows UTC and asks a camera for footage in the camera's own time.

import type { IngestBatch } from '@routly/contract';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { HOUR_MS, MINUTE_MS } from '../../config/time.js';
import { db } from '../../db/client.js';
import { calcState, sdRequest, vehicle } from '../../db/schema.js';
import { namedOf } from './named.js';

/// Zones are whole quarter hours, and a live report arrives seconds after it was taken.
const STEP = 15 * MINUTE_MS;
/// No zone is further from UTC than this; a wider gap is a clock that was never set.
const WIDEST = 14 * HOUR_MS;
const NAME = 'clock';
/// One report can be a different, plausible local time; three fresh agreeing reports are evidence.
const NO_FIX_SAMPLES = 3;
/// Remember the previous offset's samples while a replacement offset gathers its own.
const SEEN_SAMPLES = NO_FIX_SAMPLES * 2;
/// These gateway protocols wrote UTC even before rows carried `utc: true`.
const UTC_PROTOCOLS = new Set(['n9m', 'teltonika']);

type WithoutFix = {
  offsetMs: number;
  count: number;
  lastAtMs: number;
  /// Device timestamps counted for this offset, so a redelivered report counts once and the live
  /// reports that taught a boundary stay on the new side. Older state has only `lastAtMs`.
  countedAtMs?: number[];
  /// Recently counted device timestamps, whichever offset they agreed with, so a redelivered report
  /// from before a clock was set back still counts once.
  seenAtMs?: number[];
  /// The preceding learned offset's samples, kept separately so gathering newer offsets cannot
  /// evict them from the recent window and let their redelivery teach that offset again.
  previousAtMs?: number[];
  /// Newest arrival used for clock evidence; an older batch is a redelivery, not a fresh sample.
  lastReceivedAtMs?: number;
};

type Clock = {
  offsetMs: number;
  /// Live no-fix reports that round to the same offset; at the third, it is applied.
  withoutFix?: WithoutFix;
};

const countedAts = (evidence: WithoutFix): number[] => evidence.countedAtMs ?? [evidence.lastAtMs];
const seenAts = (evidence: WithoutFix): number[] =>
  evidence.seenAtMs ?? [...countedAts(evidence), evidence.lastAtMs];

async function vehiclesOf(
  idents: string[],
): Promise<Map<string, { id: string; protocol: string | null }>> {
  if (idents.length === 0) return new Map();
  return new Map(
    (
      await db
        .select({
          id: vehicle.id,
          ident: vehicle.ident,
          protocol: vehicle.protocol,
          expected: vehicle.expectedProtocol,
        })
        .from(vehicle)
        .where(inArray(vehicle.ident, idents))
    ).map((row) => [row.ident, { id: row.id, protocol: row.protocol ?? row.expected ?? null }]),
  );
}

async function stored(vehicleIds: string[]): Promise<Map<string, Clock>> {
  if (vehicleIds.length === 0) return new Map();
  return new Map(
    (
      await db
        .select({ key: calcState.deviceKey, state: calcState.state })
        .from(calcState)
        .where(and(inArray(calcState.deviceKey, vehicleIds), eq(calcState.name, NAME)))
    ).map((row) => [row.key, row.state as Clock]),
  );
}

/** How far a camera's clock runs ahead of UTC, from one report taken just before it arrived. */
export function offsetFrom(occurredAt: string, receivedAt: string): number | null {
  const gap = Date.parse(occurredAt) - Date.parse(receivedAt);
  if (!Number.isFinite(gap) || Math.abs(gap) > WIDEST) return null;
  return Math.round(gap / STEP) * STEP || 0;
}

/**
 * The batch with every camera-clock time turned to UTC. A live, valid, unmarked report updates
 * the camera's offset first, so a clock moved for summer time is followed by its next report.
 * A local-clock camera with no fix needs three live reports that agree, to a quarter hour, with
 * arrival. A fix still replaces that learned offset as soon as one arrives. A row the gateway
 * already converted is marked `utc: true`: it is left alone and teaches nothing. An unmarked row
 * from N9M or Teltonika also teaches nothing without a fix: the gateway stamps their timestamps
 * UTC and their media timestamps must never be shifted by a guessed zone. Other unmarked rows are
 * read as they always were, including rows from an older gateway's spool or the queue. A live clip
 * the gateway stamped itself is UTC already; a pulled
 * one starts where its request does, which this install holds in UTC (the gateway echoes the
 * window it was sent, in the camera's time). A split pull carries that raw camera origin in
 * startedAt and its own footage instant in filmedAt, so the difference is retained.
 */
export async function toUtc(batch: IngestBatch): Promise<IngestBatch> {
  const idents = new Set<string>();
  for (const p of batch.positions ?? []) idents.add(p.ident);
  for (const e of batch.events ?? []) idents.add(e.ident);
  for (const m of batch.media ?? []) idents.add(m.ident);
  const ids = await vehiclesOf([...idents]);
  const storedClocks = await stored([...ids.values()].map((unit) => unit.id));

  /// A camera whose clock moved teaches its new offset with its newest live fix. What the batch
  /// holds from before that fix was taken under the old offset, and a catch-up spanning a change of
  /// summer time would otherwise shift by the hour. Without a fix, three fresh reports agreeing on
  /// one offset are the threshold. Count each device timestamp once, however often its report is
  /// redelivered, so a clock set back can still teach a replacement offset from earlier device
  /// times, and keep a boundary for a new offset even when this batch taught the previous one.
  /// Their evidence stays in this batch's one write and counts only local-clock protocols.
  const learned = new Map<
    string,
    {
      at: number;
      receivedAt: number;
      before: number;
      after: number;
      /// Device timestamps of the reports that taught a no-fix boundary.
      fresh?: number[];
    }
  >();
  const learnedInBatch = new Set<string>();
  const changed = new Map<string, Clock>();
  const live = (batch.positions ?? [])
    .filter((p) => !p.utc && p.kind === 'live')
    /// A camera's local timestamps cannot order reports across different learned offsets.
    .sort((a, b) => Date.parse(a.receivedAt) - Date.parse(b.receivedAt));
  for (const p of live) {
    const unit = ids.get(p.ident);
    if (!unit) continue;
    const { id } = unit;
    const current = changed.get(id) ?? storedClocks.get(id) ?? { offsetMs: 0 };
    const offsetMs = offsetFrom(p.timestamp, p.receivedAt);
    if (offsetMs === null) continue;

    if (!namedOf(p).valid) {
      if (unit.protocol !== null && UTC_PROTOCOLS.has(unit.protocol)) continue;
      const evidence = current.withoutFix;
      const at = Date.parse(p.timestamp);
      const receivedAtMs = Date.parse(p.receivedAt);
      if (receivedAtMs < (evidence?.lastReceivedAtMs ?? -Infinity)) continue;
      const seen = evidence ? seenAts(evidence) : [];
      if (seen.includes(at) || evidence?.previousAtMs?.includes(at)) continue;
      const sameOffset = evidence?.offsetMs === offsetMs;
      const next = sameOffset ? evidence.count + 1 : 1;
      const replacing = evidence !== undefined && !sameOffset && evidence.count === NO_FIX_SAMPLES;
      const withoutFix = {
        offsetMs,
        count: Math.min(next, NO_FIX_SAMPLES),
        lastAtMs: at,
        countedAtMs: [...(sameOffset ? countedAts(evidence) : []), at].slice(-NO_FIX_SAMPLES),
        seenAtMs: [...seen, at].slice(-SEEN_SAMPLES),
        previousAtMs: replacing ? seen : evidence?.previousAtMs,
        lastReceivedAtMs: receivedAtMs,
      };
      if (next < NO_FIX_SAMPLES) changed.set(id, { ...current, withoutFix });
      else if (current.offsetMs !== offsetMs || current.withoutFix?.count !== NO_FIX_SAMPLES) {
        if (storedClocks.has(id) || learnedInBatch.has(id))
          learned.set(id, {
            at: at - offsetMs,
            receivedAt: Date.parse(p.receivedAt),
            before: current.offsetMs,
            after: offsetMs,
            fresh: withoutFix.countedAtMs,
          });
        changed.set(id, { offsetMs, withoutFix });
        learnedInBatch.add(id);
      }
      /// Agreeing reports teach nothing new but still need their delivery receipt: without it,
      /// an old batch can reach the three-sample threshold after a replacement offset is learned.
      else changed.set(id, { ...current, withoutFix });
      continue;
    }

    if (current.offsetMs === offsetMs) {
      if (storedClocks.has(id) && !current.withoutFix) continue;
    } else if (storedClocks.has(id) || learnedInBatch.has(id)) {
      learned.set(id, {
        at: Date.parse(p.timestamp) - offsetMs,
        receivedAt: Date.parse(p.receivedAt),
        before: current.offsetMs,
        after: offsetMs,
      });
    }
    changed.set(id, { offsetMs });
    learnedInBatch.add(id);
  }
  /// Together: when a fleet connects for the first time every unit of the batch is here.
  if (changed.size > 0)
    await db
      .insert(calcState)
      .values(
        [...changed].map(([id, state]) => ({
          deviceKey: id,
          name: NAME,
          state,
        })),
      )
      .onConflictDoUpdate({
        target: [calcState.deviceKey, calcState.name],
        set: { state: sql`excluded.state`, updatedAt: new Date() },
      });

  /// A live report or event received at or after the learning report is on the new side when its
  /// new-offset reading reaches that instant. A buffered event that reads before it under both
  /// offsets stays on the old side even when catch-up delivery gives it a later receipt. If only
  /// the new reading crosses the boundary, the batch cannot tell which side the event belongs to;
  /// it keeps the new-offset reading. The live reports that taught a no-fix boundary are new too.
  const utc = (ident: string, at: string, receivedAt?: string) => {
    const unit = ids.get(ident);
    const taught = learned.get(unit?.id ?? '');
    const rawAt = Date.parse(at);
    const beforeBoundary = taught && rawAt < taught.at + taught.before;
    const atBoundary = taught && rawAt === taught.at + taught.after;
    const afterReceipt =
      taught &&
      receivedAt !== undefined &&
      Date.parse(receivedAt) >= taught.receivedAt &&
      rawAt - taught.after >= taught.at;
    const fresh =
      taught !== undefined && receivedAt !== undefined && (taught.fresh?.includes(rawAt) ?? false);
    const offsetMs =
      (taught && beforeBoundary && !atBoundary && !afterReceipt && !fresh
        ? taught.before
        : unit
          ? (changed.get(unit.id) ?? storedClocks.get(unit.id))?.offsetMs
          : 0) ?? 0;
    return offsetMs ? new Date(rawAt - offsetMs).toISOString() : at;
  };
  const asked = new Map(
    (
      await db
        .select({ id: sdRequest.id, from: sdRequest.from })
        .from(sdRequest)
        .where(
          inArray(
            sdRequest.id,
            (batch.media ?? []).flatMap((m) => (m.requestId ? [m.requestId] : [])),
          ),
        )
    ).map((row) => [row.id, row.from.toISOString()]),
  );
  return {
    ...batch,
    positions: batch.positions?.map((p) =>
      p.utc
        ? p
        : {
            ...p,
            timestamp: utc(p.ident, p.timestamp, p.kind === 'live' ? p.receivedAt : undefined),
          },
    ),
    events: batch.events?.map((e) =>
      e.utc ? e : { ...e, occurredAt: utc(e.ident, e.occurredAt, e.receivedAt) },
    ),
    media: batch.media?.map((m) => {
      if (m.utc) return m;
      if (m.requestId) {
        const from = asked.get(m.requestId);
        if (!from) return m;
        if (!m.filmedAt) return { ...m, startedAt: from };
        const startedAt = new Date(
          Date.parse(from) + Date.parse(m.filmedAt) - Date.parse(m.startedAt),
        ).toISOString();
        return { ...m, startedAt, filmedAt: startedAt };
      }
      if (m.kind !== 'live_record') return { ...m, startedAt: utc(m.ident, m.startedAt) };
      return m.filmedAt ? { ...m, filmedAt: utc(m.ident, m.filmedAt) } : m;
    }),
  };
}

/** How far this vehicle's camera clock runs ahead of UTC; 0 until it has reported live. */
export async function offsetOf(vehicleId: string): Promise<number> {
  const [row] = await db
    .select({ protocol: vehicle.protocol, expected: vehicle.expectedProtocol })
    .from(vehicle)
    .where(eq(vehicle.id, vehicleId));
  /// The gateway converts N9M card times itself with the recorder's own zone, so its card
  /// already speaks UTC; adding this install's learned offset would shift it a second time.
  if ((row?.protocol ?? row?.expected) === 'n9m') return 0;
  return (await stored([vehicleId])).get(vehicleId)?.offsetMs ?? 0;
}

/** A UTC instant as the camera's own clock reads it, still written as an ISO string. */
export const onCamera = async (vehicleId: string, at: Date): Promise<string> =>
  new Date(at.getTime() + (await offsetOf(vehicleId))).toISOString();

/** Reads times the camera's clock gave back as UTC, its offset looked up once for all of them. */
export async function fromCamera(vehicleId: string): Promise<(at: string) => string> {
  const offset = await offsetOf(vehicleId);
  return (at) => new Date(Date.parse(at) - offset).toISOString();
}
