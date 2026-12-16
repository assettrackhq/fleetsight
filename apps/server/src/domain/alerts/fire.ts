// The engine's starts and ends of alert episodes as firings. A transition's id is the same however
// often its fixes are fed again, so the firing key made from it is written once: a recompute or a
// re-paid batch finds it there and fires nothing twice.
import type { AlertEdge } from '@fleetsight-core/contract';
import {
  type AnyColumn,
  and,
  count,
  desc,
  eq,
  gt,
  gte,
  inArray,
  lte,
  notExists,
  sql,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  alertSlug,
  alertsFor,
  alertTransition,
  engineContext,
  type Judged,
  type Transition,
} from '../../adapters/engine/index.js';
import { limits } from '../../config/limits.js';
import { MINUTE_MS, SECOND_MS } from '../../config/time.js';
import { columns, db } from '../../db/client.js';
import { type AlertRow, alert, alertAction, alertFiring, vehicle } from '../../db/schema.js';
import { newId } from '../../infra/id.js';
import { installZone } from '../settings/index.js';
import { readyAt } from './media.js';
import { placeFirings } from './places.js';
import { judgedLive } from './rejudge.js';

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
};

/// The connectivity monitor's silences, which every connection alert covering the unit hears.
const SILENCE = /^connectivity:(start|end)$/;

const num = (v: unknown) => (typeof v === 'number' ? v : null);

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

/// Firings of this alert, unit and edge up to `at`.
const before = (row: AlertRow, f: Firing, edge: AlertEdge) =>
  and(
    eq(alertFiring.alertId, row.id),
    eq(alertFiring.vehicleId, f.t.vehicleId),
    eq(alertFiring.edge, edge),
    lte(alertFiring.at, f.t.timestamp),
  );

/// Firings of the same zone as `f`, when it names one: an inside zone trigger is one episode per
/// zone, so its start pairs, cools and counts towards the cap with that zone's alone.
const sameZone = (f: Firing) =>
  f.place?.zoneId ? sql`${alertFiring.trigger} ->> 'zoneId' = ${f.place.zoneId}` : undefined;

/// When an end's episode began: its duration back from its end.
export const beganAt = (f: Firing) => {
  const duration = num(f.t.data.duration);
  return duration === null ? null : new Date(f.t.timestamp.getTime() - duration * SECOND_MS);
};

/**
 * The start firing of an end's episode, if one was written. A camera end's is the newest start of
 * its reason and channel with no end of theirs written since; an engine end's is the newest start
 * inside its duration.
 */
async function startOf(row: AlertRow, f: Firing) {
  const began = beganAt(f);
  const ends = alias(alertFiring, 'ends');
  const same = (pairs: NonNullable<Firing['pairs']>, trigger: AnyColumn) =>
    sql`${trigger} ->> 'reason' = ${pairs.reason} and ${trigger} -> 'channel' = ${JSON.stringify(pairs.channel)}::jsonb`;
  const [start] = await db
    .select({ status: alertFiring.status, key: alertFiring.key, at: alertFiring.at })
    .from(alertFiring)
    .where(
      f.pairs
        ? and(
            before(row, f, 'start'),
            same(f.pairs, alertFiring.trigger),
            notExists(
              db
                .select({ one: sql`1` })
                .from(ends)
                .where(
                  and(
                    eq(ends.alertId, row.id),
                    eq(ends.vehicleId, f.t.vehicleId),
                    eq(ends.edge, 'end'),
                    same(f.pairs, ends.trigger),
                    gte(ends.at, alertFiring.at),
                    lte(ends.at, f.t.timestamp),
                  ),
                ),
            ),
          )
        : and(before(row, f, 'start'), began ? gte(alertFiring.at, began) : undefined, sameZone(f)),
    )
    .orderBy(desc(alertFiring.at))
    .limit(1);
  return start;
}

/// Whether a moment is one the alert listens at: after what it holds on last changed, inside its
/// dates.
const listens = (row: AlertRow, at: Date) =>
  at >= row.triggerEditedAt &&
  (!row.activeFrom || at >= row.activeFrom) &&
  (!row.activeTo || at < row.activeTo);

/**
 * What a firing comes to, or null when it is passed over: an end whose start was passed over goes
 * too. `late` when `heard` is past `FS_ALERT_LATEST_MINUTES` before now, `cooled` inside the
 * cooldown of the unit's last fired one of the same edge, `capped` once the unit's day has as many
 * episodes as the alert allows; `fired` otherwise. An episode counts by its start, or by its end
 * when the alert acts on the end only, and an end goes as its start went. Only `fired` ones count
 * towards the next, and for an inside zone trigger only those of the firing's own zone.
 */
async function statusOf(
  row: AlertRow,
  f: Firing,
  heard: Date,
  now: Date,
  zone: string,
  judged?: Judged,
) {
  const at = f.t.timestamp;
  const counted: AlertEdge = row.edges.includes('start') ? 'start' : 'end';
  let start: Awaited<ReturnType<typeof startOf>>;
  const done = (status: 'fired' | 'late' | 'cooled' | 'capped') => ({ status, start });
  if (f.edge === 'start' || counted === 'end') {
    const began = f.edge === 'start' ? at : (beganAt(f) ?? at);
    if (!listens(row, began)) return null;
  } else {
    start = await startOf(row, f);
    if (!start) return null;
  }
  /// A recompute over fixes the live feed judged: what it finds again there is written, not acted.
  if (judged && (await judgedLive(row, f, start, judged))) return done('late');
  if (now.getTime() - heard.getTime() > limits.firings.latest) return done('late');
  const fired = (edge: AlertEdge) =>
    and(before(row, f, edge), eq(alertFiring.status, 'fired'), sameZone(f));
  const { cooldownMin, capPerDay } = row.timing;
  if (cooldownMin > 0) {
    const since = new Date(at.getTime() - cooldownMin * MINUTE_MS);
    const [hit] = await db
      .select({ id: alertFiring.id })
      .from(alertFiring)
      .where(and(fired(f.edge), gt(alertFiring.at, since)))
      .limit(1);
    if (hit) return done('cooled');
  }
  if (capPerDay === null) return done('fired');
  if (start) return done(start.status === 'capped' ? 'capped' : 'fired');
  const day = (stamp: unknown) => sql`(${stamp} at time zone ${zone})::date`;
  const [today] = await db
    .select({ n: count() })
    .from(alertFiring)
    .where(
      and(
        fired(counted),
        sql`${day(alertFiring.at)} = ${day(sql`${at.toISOString()}::timestamptz`)}`,
      ),
    );
  return done((today?.n ?? 0) >= capPerDay ? 'capped' : 'fired');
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
 * the episode's last moment. `closedSince` says the server's clock closed these, in a sweep that
 * looked back to then: a moment before it was found by this sweep, not heard when it happened, and
 * a server that was down finds days-old ones late. `judged` says a recompute made these over fixes
 * the live feed judged while it waited (`judgedLive`).
 */
export async function fireTransitions(
  transitions: Transition[],
  now = new Date(),
  closedSince?: Date,
  judged?: Judged,
): Promise<number> {
  const quiet = transitions.filter((t) => SILENCE.test(t.type));
  const listening =
    quiet.length === 0 ? new Map() : await alertsFor([...new Set(quiet.map((t) => t.vehicleId))]);
  const mine = transitions.flatMap((t): Firing[] => {
    const named = alertTransition(t.type);
    if (named) return [{ t, ...named }];
    const edge = SILENCE.exec(t.type)?.[1] as AlertEdge | undefined;
    if (!edge) return [];
    return (listening.get(t.vehicleId) ?? [])
      .filter((row: AlertRow) => row.trigger.kind === 'connection')
      .map((row: AlertRow) => ({ t, alertId: row.id, edge }));
  });
  return await writeFirings(mine, now, closedSince, judged);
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
): Promise<number> {
  const sorted = [...firings].sort((a, b) => a.t.timestamp.getTime() - b.t.timestamp.getTime());
  if (sorted.length === 0) return 0;
  const [alerts, units] = await Promise.all([
    db
      .select(columns(alert))
      .from(alert)
      .where(inArray(alert.id, [...new Set(sorted.map((f) => f.alertId))])),
    db
      .select({ id: vehicle.id, name: vehicle.name })
      .from(vehicle)
      .where(inArray(vehicle.id, [...new Set(sorted.map((f) => f.t.vehicleId))])),
  ]);
  const mine = await placeFirings(sorted, alerts);
  const byId = new Map(alerts.map((row) => [row.id, row]));
  const names = new Map(units.map((unit) => [unit.id, unit.name]));
  const zone = await installZone();
  const bridge = await bridging(mine);
  let written = 0;
  for (const f of mine) {
    const row = byId.get(f.alertId);
    const unitName = names.get(f.t.vehicleId);
    const at = f.t.timestamp;
    if (!row?.enabled || unitName === undefined || !row.edges.includes(f.edge)) continue;
    if (row.activeTo && at >= row.activeTo) continue;
    const quiet = f.edge === 'end' ? bridge(f) * SECOND_MS : 0;
    const heard = f.heard ?? new Date(Math.max(at.getTime() + quiet, closedSince?.getTime() ?? 0));
    const outcome = await statusOf(row, f, heard, now, zone, judged);
    if (!outcome) continue;
    const { status, start } = outcome;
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
      if (status === 'fired' && row.actions.length > 0)
        await tx.insert(alertAction).values(
          row.actions.map((action, index) => ({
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
