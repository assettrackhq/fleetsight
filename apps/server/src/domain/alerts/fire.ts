// The engine's starts and ends of alert episodes as firings. A transition's id is the same however
// often its fixes are fed again, so the firing key made from it is written once: a recompute or a
// re-paid batch finds it there and fires nothing twice.
import type { AlertEdge } from '@routly/contract';
import { inArray } from 'drizzle-orm';
import {
  alertSlug,
  alertsFor,
  alertTransition,
  engineContext,
  gapMs,
  type Judged,
  type Transition,
  tripSettingsOf,
} from '../../adapters/engine/index.js';
import { SECOND_MS } from '../../config/time.js';
import { columns, db } from '../../db/client.js';
import { type AlertRow, alert, alertAction, alertFiring, vehicle } from '../../db/schema.js';
import { newId } from '../../infra/id.js';
import { installZone } from '../settings/index.js';
import { freshLate } from './late.js';
import { readyAt } from './media.js';
import { placeFirings } from './places.js';
import { beganAt, num, statusOf } from './status.js';

export { beganAt };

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
async function bridging(mine: Firing[]): Promise<(f: Firing) => number> {
  const ends = mine.filter((f) => f.edge === 'end' && alertTransition(f.t.type));
  if (ends.length === 0) return () => 0;
  const profiles = await engineContext.profiles('calculators', [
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
 * Writes the firing each alert transition makes, oldest first, with one waiting action per action
 * the alert held then; answers how many were new. A transition is passed over when its alert is
 * gone or off, does not act on its edge, or its episode began outside the alert's dates or before
 * what it holds on last changed.
 *
 * Each is late by when the server could first have heard it: a start at its moment, an end only
 * once its calculator stopped bridging the break, which a long `ignoreUnderS` makes an hour after
 * the episode's last moment. An end is heard when the silence completed even when a sweep closed
 * it, so an episode a recompute left open days in the past is late, not found now. `closedSince`
 * says the server's clock closed these, in a sweep that looked back to then: a start the sweep
 * found is heard no earlier than that, and a server that was down finds days-old ones late.
 * `judged` says a recompute made these over fixes the live feed judged while it waited
 * (`judgedLive`). `checkReceivedAt` says the source rows are old history whose own arrival
 * decides freshness, as a recompute reads them; the live ingest path passes false for rows it has
 * just stored.
 */
export async function fireTransitions(
  transitions: Transition[],
  now = new Date(),
  closedSince?: Date,
  judged?: Judged,
  checkReceivedAt = true,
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
  return await writeFirings(mine, now, closedSince, judged, checkReceivedAt);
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
  const zone = await installZone();
  const bridge = await bridging(mine);
  const heardOf = (f: Firing) => {
    if (f.heard) return f.heard;
    const at = f.t.timestamp.getTime();
    const bridged = at + (f.edge === 'end' ? bridge(f) * SECOND_MS : 0);
    /// An alert's end closed by a silence (a sweeper transition carries no position) completes
    /// after the longer of the alert's bridge and the unit's gap; one made by a message is heard
    /// then. Connection ends keep the last sweep as the floor they were heard no earlier than.
    if (f.edge === 'end' && alertTransition(f.t.type)) {
      if (!('lat' in f.t) && !('lon' in f.t))
        return new Date(
          at + Math.max(bridge(f) * SECOND_MS, gaps.get(f.t.vehicleId) ?? defaultGap),
        );
      return new Date(bridged);
    }
    return new Date(Math.max(bridged, closedSince?.getTime() ?? 0));
  };
  const fresh = await freshLate(mine, byId, unitsById, heardOf, now, checkReceivedAt);
  /// Each start's end in this batch, so a later late start already pulling the same episode is
  /// not pulled again; an open episode has none.
  const spot = (f: Firing) => `${f.alertId}\u0000${f.t.vehicleId}\u0000${f.place?.zoneId ?? ''}`;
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
  let written = 0;
  for (const f of mine) {
    const row = byId.get(f.alertId);
    const unitName = unitsById.get(f.t.vehicleId)?.name;
    const at = f.t.timestamp;
    if (!row?.enabled || unitName === undefined || !row.edges.includes(f.edge)) continue;
    if (row.activeTo && at >= row.activeTo) continue;
    const heard = heardOf(f);
    const outcome = await statusOf(
      row,
      f,
      heard,
      now,
      zone,
      fresh.has(f),
      judged,
      episodeEnds.get(f),
    );
    if (!outcome) continue;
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
      const kept =
        status === 'fired'
          ? row.actions.map((action, index) => ({ action, index }))
          : pull
            ? row.actions.flatMap((action, index) =>
                action.kind === 'video' || action.kind === 'image' ? [{ action, index }] : [],
              )
            : [];
      if (kept.length > 0)
        await tx.insert(alertAction).values(
          kept.map(({ action, index }) => ({
            id: newId(),
            firingId: firing.id,
            index,
            kind: action.kind,
            action,
            status: 'waiting' as const,
            /// A clip or a still is not on the camera's card yet; waiting here spends no try.
            retryAt: readyAt(action, at),
          })),
        );
      return true;
    });
    if (made) written += 1;
  }
  return written;
}
