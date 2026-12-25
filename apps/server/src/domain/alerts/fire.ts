// The engine's starts and ends of alert episodes as firings. A transition's id is the same however
// often its fixes are fed again, so the firing key made from it is written once: a recompute or a
// re-paid batch finds it there and fires nothing twice.
import type { AlertEdge } from '@routly/contract';
import { eq, inArray } from 'drizzle-orm';
import {
  alertSlug,
  alertsFor,
  alertTransition,
  engineContextIn,
  gapMs,
  isHeard,
  type Judged,
  type Transition,
  tripSettingsOf,
} from '../../adapters/engine/index.js';
import { limits } from '../../config/limits.js';
import { SECOND_MS } from '../../config/time.js';
import { columns, db } from '../../db/client.js';
import { type AlertRow, alert, alertAction, alertFiring, vehicle } from '../../db/schema.js';
import { newId } from '../../infra/id.js';
import { installZone, type RunSettings } from '../settings/index.js';
import { freshLate, type SweepEvidence, waitedSweeps } from './late.js';
import { readyAt } from './media.js';
import { placeFirings } from './places.js';
import { type Promoted, promotedStart } from './promote.js';
import { beganAt, num, statusOf } from './status.js';

export { beganAt };

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Status = 'fired' | 'late' | 'cooled' | 'capped';

/// The actions a firing keeps: all of them when it fired, its clip and still when it pulls late.
const keptActions = (row: AlertRow, status: Status, pull: boolean) =>
  status === 'fired'
    ? row.actions.map((action, index) => ({ action, index }))
    : pull
      ? row.actions.flatMap((action, index) =>
          action.kind === 'video' || action.kind === 'image' ? [{ action, index }] : [],
        )
      : [];

/// Writes one waiting action per action the firing keeps, at the moment of the firing.
const addActions = async (
  tx: Tx,
  firingId: string,
  row: AlertRow,
  status: Status,
  pull: boolean,
  at: Date,
) => {
  const kept = keptActions(row, status, pull);
  if (kept.length === 0) return;
  await tx.insert(alertAction).values(
    kept.map(({ action, index }) => ({
      id: newId(),
      firingId,
      index,
      kind: action.kind,
      action,
      status: 'waiting' as const,
      /// A clip or a still is not on the camera's card yet; waiting here spends no try.
      retryAt: readyAt(action, at),
    })),
  );
};

/// Promotes a late repeated start an end proved distinct, with the actions its new status keeps.
const promote = (row: AlertRow, { id, at, outcome: { status, pull } }: Promoted) =>
  db.transaction(async (tx) => {
    await tx.update(alertFiring).set({ status }).where(eq(alertFiring.id, id));
    await addActions(tx, id, row, status, pull, at);
  });

/// A start or an end to write: an engine transition, or a moment shaped as one. A moment brings its
/// own `trigger` and, when the server learned of it later than it happened, when it was `heard`.
export type Firing = {
  t: Pick<Transition, 'id' | 'type' | 'vehicleId' | 'timestamp' | 'data'> & {
    lat?: number | null;
    lon?: number | null;
  };
  alertId: string;
  edge: AlertEdge;
  trigger?: Record<string, unknown>;
  heard?: Date;
  /// What pairs a camera end with its start: the same reason and channel. Not the onset, which an
  /// offline notice moves while the unit stays offline.
  pairs?: { reason: string; channel: number | null };
  /// The zone a zone trigger's firing was for: its id inside, none outside; `zone` is its name.
  place?: { zoneId: string | null; zone: string };
  /// What a firing was made from when that can make a late firing pull: a transition's telemetry
  /// row at its moment, or the event row itself. Absent for camera and connection moments.
  origin?: { kind: 'transition' } | { kind: 'event'; eventId: string };
};

/// The connectivity monitor's silences, which every connection alert covering the unit hears.
const SILENCE = /^connectivity:(start|end)$/;

/// What a firing keeps of what was measured: where it began, and at an end how long, how far and
/// how fast the episode went.
export function triggerOf({ t, edge, trigger, place }: Firing): Record<string, unknown> {
  if (trigger) return trigger;
  const where = place
    ? { zone: place.zone, ...(place.zoneId === null ? {} : { zoneId: place.zoneId }) }
    : {};
  if (edge === 'start') return { lat: t.lat ?? null, lon: t.lon ?? null, ...where };
  const { duration, distance, maxSpeed, startLat, startLon } = t.data;
  return {
    lat: num(startLat),
    lon: num(startLon),
    duration: num(duration),
    distance: num(distance),
    maxSpeed: num(maxSpeed),
    ...where,
  };
}

/// How long each alert calculator on each unit bridges a break, as the unit resolves it.
async function bridging(mine: Firing[], run?: RunSettings): Promise<(f: Firing) => number> {
  const ends = mine.filter((f) => f.edge === 'end' && alertTransition(f.t.type));
  if (ends.length === 0) return () => 0;
  const profiles = await engineContextIn(run).profiles('calculators', [
    ...new Set(ends.map((f) => f.t.vehicleId)),
  ]);
  return (f) => {
    const config = profiles.get(f.t.vehicleId)?.config as
      | Record<string, { behavior?: { maxInactiveS?: number } }>
      | undefined;
    return config?.[alertSlug(f.alertId)]?.behavior?.maxInactiveS ?? 0;
  };
}

/**
 * Writes the firing each alert transition makes, oldest first, with a waiting action per action the
 * alert held then; answers how many were new. A transition is passed over when its alert is gone or
 * off, does not act on its edge, or began outside its dates or before its last change.
 *
 * A start is heard at its moment and an end at its last moment plus its bridge; a sweep closure
 * adds the unit's gap, except a heard sensor alert, which closes at max(gap, ignore-under). Only
 * `closedSince` marks a sweep; it floors a swept start and a swept end whose episode has a fired
 * start with no end firing at or after it and whose unit's recompute was asked no later than the
 * sweep that would have closed the end, so a recompute-held end is sent while an old upload, an
 * end-only alert with no start row, or an end a returning message closed stays late. `judged`
 * writes recompute firings over live-judged fixes; `checkReceivedAt` decides footage freshness from
 * arrival; `askedAt` is each unit's ask time; `sweep` is its run evidence.
 */
export async function fireTransitions(
  transitions: Transition[],
  now = new Date(),
  closedSince?: Date,
  judged?: Judged,
  checkReceivedAt = true,
  askedAt?: Map<string, Date>,
  run?: RunSettings,
  sweep?: SweepEvidence,
): Promise<number> {
  const quiet = transitions.filter((t) => SILENCE.test(t.type));
  const listening =
    quiet.length === 0 ? new Map() : await alertsFor([...new Set(quiet.map((t) => t.vehicleId))]);
  const mine = transitions.flatMap((t): Firing[] => {
    const named = alertTransition(t.type);
    if (named) return [{ t, ...named, origin: { kind: 'transition' } as const }];
    const edge = SILENCE.exec(t.type)?.[1] as AlertEdge | undefined;
    if (!edge) return [];
    return (listening.get(t.vehicleId) ?? [])
      .filter((row: AlertRow) => row.trigger.kind === 'connection')
      .map((row: AlertRow) => ({ t, alertId: row.id, edge }));
  });
  return await writeFirings(mine, now, closedSince, judged, checkReceivedAt, askedAt, run, sweep);
}

/**
 * Writes each firing, oldest first, with one waiting action per action the alert held then;
 * answers how many were new. The rules of `fireTransitions` hold for every caller, moments too.
 */
export async function writeFirings(
  firings: Firing[],
  now: Date,
  closedSince?: Date,
  judged?: Judged,
  checkReceivedAt = true,
  askedAt?: Map<string, Date>,
  run?: RunSettings,
  sweep?: SweepEvidence,
): Promise<number> {
  const sorted = [...firings].sort((a, b) => a.t.timestamp.getTime() - b.t.timestamp.getTime());
  if (sorted.length === 0) return 0;
  const [alerts, units] = await Promise.all([
    db
      .select(columns(alert))
      .from(alert)
      .where(inArray(alert.id, [...new Set(sorted.map((f) => f.alertId))])),
    db
      .select({
        id: vehicle.id,
        name: vehicle.name,
        ident: vehicle.ident,
        trip: vehicle.trip,
      })
      .from(vehicle)
      .where(inArray(vehicle.id, [...new Set(sorted.map((f) => f.t.vehicleId))])),
  ]);
  const mine = await placeFirings(sorted, alerts);
  const byId = new Map(alerts.map((row) => [row.id, row]));
  const unitsById = new Map(units.map((unit) => [unit.id, unit]));
  const gaps = new Map(units.map((unit) => [unit.id, gapMs(tripSettingsOf(unit))]));
  const defaultGap = gapMs(tripSettingsOf({ trip: {} }));
  const heard = new Set(alerts.filter(isHeard).map((row) => row.id));
  const zone = run?.timezone ?? (await installZone());
  const bridge = await bridging(mine, run);
  const floor = closedSince?.getTime() ?? 0;
  /// Only runSweeps gives closedSince: a sweep may have waited behind a recompute. An end
  /// closeBefore made when a returning message followed a silence is heard at its own moment.
  const swept = (f: Firing) =>
    closedSince !== undefined &&
    f.edge === 'end' &&
    alertTransition(f.t.type) &&
    !('lat' in f.t || 'lon' in f.t);
  const baseAt = (f: Firing) => {
    const at = f.t.timestamp.getTime();
    if (f.edge !== 'end' || !alertTransition(f.t.type)) return at;
    const bridged = bridge(f) * SECOND_MS;
    if (!swept(f)) return at + bridged;
    const gap = gaps.get(f.t.vehicleId) ?? defaultGap;
    /// A heard sensor alert closes at its own silence, max(gap, ignore-under); the rest add the gap.
    return at + (heard.has(f.alertId) ? Math.max(gap, bridged) : bridged + gap);
  };
  /// A swept end whose silence completed before the last sweep may still be a real one if a
  /// recompute held the unit back; only an open fired start of its episode shows that.
  const delayed = mine.filter(
    (f) => swept(f) && baseAt(f) < floor && now.getTime() - baseAt(f) > limits.firings.latest,
  );
  const waited = await waitedSweeps(delayed, now, askedAt ?? new Map(), baseAt, floor, sweep);
  const heardOf = (f: Firing) => {
    if (f.heard) return f.heard;
    const base = baseAt(f);
    return new Date(swept(f) && !waited.has(f) ? base : Math.max(base, floor));
  };
  const fresh = await freshLate(mine, byId, unitsById, heardOf, now, checkReceivedAt);
  /// Each start's end in this batch, so a later late start already pulling the same episode is
  /// not pulled again; an open episode has none.
  const spot = (f: Firing) => `${f.alertId}\u0000${f.t.vehicleId}\u0000${f.place?.zoneId ?? ''}`;
  /// Each spot's ends in this batch, oldest first, so a start in it before a later told one sees
  /// an end between them that is not written yet.
  const batchEnds = new Map<string, Date[]>();
  for (const g of mine) {
    if (g.edge !== 'end') continue;
    const key = spot(g);
    batchEnds.set(key, [...(batchEnds.get(key) ?? []), g.t.timestamp]);
  }
  const nextEnd = new Map<string, Date>();
  const episodeEnds = new Map<Firing, Date>();
  for (const g of [...mine].reverse()) {
    const key = spot(g);
    if (g.edge === 'end') nextEnd.set(key, g.t.timestamp);
    else {
      const end = nextEnd.get(key);
      if (end && end.getTime() >= g.t.timestamp.getTime()) episodeEnds.set(g, end);
    }
  }
  /// Starts written here were judged beside the ends of this batch, so none of those brings one back.
  const begun = new Set<string>();
  let written = 0;
  for (const f of mine) {
    const row = byId.get(f.alertId);
    const unitName = unitsById.get(f.t.vehicleId)?.name;
    const at = f.t.timestamp;
    if (!row?.enabled || unitName === undefined) continue;
    if (row.activeTo && at >= row.activeTo) continue;
    /// An untold end still bounds its episode and may promote a held-back start; none is written.
    const told = row.edges.includes(f.edge);
    if (!told && !(f.edge === 'end' && alertTransition(f.t.type))) continue;
    const heard = heardOf(f);
    const judge = () =>
      statusOf(
        row,
        f,
        heard,
        now,
        zone,
        fresh.has(f),
        judged,
        episodeEnds.get(f),
        batchEnds.get(spot(f)),
      );
    let outcome = await judge();
    if (!outcome) continue;
    const promoted =
      outcome.start && begun.has(outcome.start.key)
        ? null
        : await promotedStart(
            row,
            f,
            outcome.start,
            now,
            zone,
            judged,
            heardOf,
            unitsById,
            checkReceivedAt,
          );
    if (promoted) {
      await promote(row, promoted);
      /// An end goes as its start went, and the start has just changed.
      outcome = (await judge()) ?? outcome;
    }
    if (!told) continue;
    const { status, start, pull } = outcome;
    /// A camera end takes the key and the onset of the start it pairs with.
    const paired = f.pairs && start;
    const key = paired ? `${start.key}:end` : `alert:${row.id}:${f.t.id}`;
    const trigger = paired
      ? {
          ...triggerOf(f),
          since: start.at.toISOString(),
          duration: Math.round((at.getTime() - start.at.getTime()) / SECOND_MS),
        }
      : triggerOf(f);
    const made = await db.transaction(async (tx) => {
      const [firing] = await tx
        .insert(alertFiring)
        .values({
          id: newId(),
          alertId: row.id,
          alertName: row.name,
          level: row.level,
          vehicleId: f.t.vehicleId,
          unitName,
          key,
          at,
          edge: f.edge,
          trigger,
          status,
        })
        .onConflictDoNothing()
        .returning({ id: alertFiring.id });
      if (!firing) return false;
      await addActions(tx, firing.id, row, status, pull, at);
      return true;
    });
    if (!made) continue;
    written += 1;
    if (f.edge === 'start') begun.add(key);
  }
  return written;
}
