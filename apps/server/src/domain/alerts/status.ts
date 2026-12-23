// How a firing is judged when written: passed over, late, cooled, capped or fired, with the
// cooldown and daily cap read against earlier episodes. A live firing counts only fired ones; a
// late one that pulls counts earlier fired and late ones that pulled too.
import type { AlertEdge } from '@routly/contract';
import {
  type AnyColumn,
  and,
  count,
  desc,
  eq,
  exists,
  gt,
  gte,
  inArray,
  lte,
  notExists,
  or,
  sql,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Judged } from '../../adapters/engine/index.js';
import { limits } from '../../config/limits.js';
import { MINUTE_MS, SECOND_MS } from '../../config/time.js';
import { db } from '../../db/client.js';
import { type AlertRow, alertAction, alertFiring } from '../../db/schema.js';
import type { Firing } from './fire.js';
import { judgedLive } from './rejudge.js';

export const num = (v: unknown) => (typeof v === 'number' ? v : null);

/// Whether the firing read has a clip or a still among its actions.
const pulledMedia = () =>
  exists(
    db
      .select({ one: sql`1` })
      .from(alertAction)
      .where(
        and(
          eq(alertAction.firingId, alertFiring.id),
          inArray(alertAction.kind, ['video', 'image']),
        ),
      ),
  );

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
    .select({
      status: alertFiring.status,
      key: alertFiring.key,
      at: alertFiring.at,
      pulled: sql<boolean>`${pulledMedia()}`,
    })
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

/// Whether an earlier late start that pulled is the same episode as this start: it lies after
/// `f` and not after the episode's end, or the episode is still open when there is no end.
async function pulledAhead(row: AlertRow, f: Firing, end: Date | undefined) {
  const [hit] = await db
    .select({ id: alertFiring.id })
    .from(alertFiring)
    .where(
      and(
        eq(alertFiring.alertId, row.id),
        eq(alertFiring.vehicleId, f.t.vehicleId),
        eq(alertFiring.edge, 'start'),
        eq(alertFiring.status, 'late'),
        gt(alertFiring.at, f.t.timestamp),
        end ? lte(alertFiring.at, end) : undefined,
        sameZone(f),
        pulledMedia(),
      ),
    )
    .limit(1);
  return hit !== undefined;
}

/**
 * What a firing comes to, or null when it is passed over: an end whose start was passed over goes
 * too. `late` when `heard` is past `FS_ALERT_LATEST_MINUTES` before now, `cooled` inside the
 * cooldown of the unit's last episode of the same edge, `capped` once the unit's day has as many
 * episodes as the alert allows; `fired` otherwise. A late firing with fresh source pulls only its
 * video and image actions; a live one cools and caps against only fired rows, while
 * a late pull counts earlier fired rows and late ones that pulled too. One that pulls nothing
 * returns early as before. A late start whose same episode already pulled later pulls nothing.
 * An episode counts by its start, or by its end when the alert acts on the end only, and an end
 * goes as its start went: one whose start was late and pulled nothing is late too, while one whose
 * late start pulled goes on; for an inside zone trigger only those of the firing's own zone.
 */
export async function statusOf(
  row: AlertRow,
  f: Firing,
  heard: Date,
  now: Date,
  zone: string,
  fresh: boolean,
  judged?: Judged,
  episodeEnd?: Date,
) {
  const at = f.t.timestamp;
  const counted: AlertEdge = row.edges.includes('start') ? 'start' : 'end';
  let start: Awaited<ReturnType<typeof startOf>>;
  const done = (status: 'fired' | 'late' | 'cooled' | 'capped', pull = false) => ({
    status,
    start,
    pull,
  });
  if (f.edge === 'start' || counted === 'end') {
    const began = f.edge === 'start' ? at : (beganAt(f) ?? at);
    if (!listens(row, began)) return null;
  } else {
    start = await startOf(row, f);
    if (!start) return null;
  }
  /// A recompute over fixes the live feed judged: what it finds again there is written, not acted.
  if (judged && (await judgedLive(row, f, start, judged))) return done('late');
  /// An end whose start was late and pulled nothing is late too, as `judgedLive` does for judged
  /// ones; one whose late start pulled goes on to write its clip too.
  if (f.edge === 'end' && start?.status === 'late' && !start.pulled) return done('late');
  const old = now.getTime() - heard.getTime() > limits.firings.latest;
  const pull = old && fresh && (f.edge !== 'start' || !(await pulledAhead(row, f, episodeEnd)));
  if (old && !pull) return done('late');
  const fired = (edge: AlertEdge) =>
    and(
      before(row, f, edge),
      sameZone(f),
      pull
        ? or(eq(alertFiring.status, 'fired'), and(eq(alertFiring.status, 'late'), pulledMedia()))
        : eq(alertFiring.status, 'fired'),
    );
  const finish = (status: 'fired' | 'cooled' | 'capped') =>
    pull && status === 'fired' ? done('late', true) : done(status);
  const { cooldownMin, capPerDay } = row.timing;
  if (cooldownMin > 0) {
    const since = new Date(at.getTime() - cooldownMin * MINUTE_MS);
    const [hit] = await db
      .select({ id: alertFiring.id })
      .from(alertFiring)
      .where(and(fired(f.edge), gt(alertFiring.at, since)))
      .limit(1);
    if (hit) return finish('cooled');
  }
  if (capPerDay === null) return finish('fired');
  if (start) return finish(start.status === 'capped' ? 'capped' : 'fired');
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
  return finish((today?.n ?? 0) >= capPerDay ? 'capped' : 'fired');
}
