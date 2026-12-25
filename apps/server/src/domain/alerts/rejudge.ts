// What a recompute derives again for fixes the live feed already judged while the recompute waited
// to begin: written, so the firings list shows it, but not acted on a second time.
import { type AnyColumn, and, asc, eq, gt, gte, isNull, lt, lte, or, sql } from 'drizzle-orm';
import {
  alertHears,
  alertSlug,
  heardRows,
  isHeard,
  type Judged,
  judgedAt,
  type Partitioned,
  placedFix,
  STATES,
  stampedInTime,
  toRow,
} from '../../adapters/engine/index.js';
import { limits } from '../../config/limits.js';
import { columns, db } from '../../db/client.js';
import {
  type AlertRow,
  alertFiring,
  calcState,
  interval,
  telemetry,
  vehicle,
} from '../../db/schema.js';
import { beganAt, type Firing } from './fire.js';

/**
 * Whether a recompute's firing repeats what the live feed judged while it waited.
 *
 * A start is passed over when:
 * - the live feed judged its fix, unless it is a transition whose message arrived at or after the
 *   live cursor (`judged.to`);
 * - a live-fired start since `judged.from` is still open: its stored interval has not ended before
 *   this start, or the first message after its end that the alert reads (a placed fix, or a heard
 *   message the alert hears) arrived after this start's own message did; rows without receipt times
 *   stay unknown, and a heard span past `judgedSpanMessages` stays unknown. One whose episode the
 *   recompute did not keep, a trip too short or an alert not held long enough, has no interval and
 *   is over once every message between the two arrived by this start's own. One inside this start's
 *   own episode is that episode told already: a late message moved its start.
 *
 * An end is passed over when:
 * - its start was late and pulled nothing;
 * - an end firing for the same alert, unit and zone already exists at or after the start.
 */
export async function judgedLive(
  row: AlertRow,
  f: Firing,
  start: { status: string; at: Date; pulled: boolean } | undefined,
  judged: Judged,
): Promise<boolean> {
  const mine = (t: { alertId: AnyColumn; vehicleId: AnyColumn; trigger: AnyColumn }) =>
    and(
      eq(t.alertId, row.id),
      eq(t.vehicleId, f.t.vehicleId),
      f.place?.zoneId ? sql`${t.trigger} ->> 'zoneId' = ${f.place.zoneId}` : undefined,
    );
  const [unit] =
    f.edge === 'start'
      ? await db
          .select({ ident: vehicle.ident })
          .from(vehicle)
          .where(eq(vehicle.id, f.t.vehicleId))
          .limit(1)
      : [];
  const unitIdent = unit?.ident ?? '';
  if (f.edge === 'start' && judgedAt(judged, f.t.timestamp)) {
    if (f.origin?.kind !== 'transition') return true;
    /// A point that arrived beyond the row's live cursor is still news, not what the feed judged.
    const [arrived] = await db
      .select({ at: telemetry.receivedAt })
      .from(telemetry)
      .where(
        and(
          eq(telemetry.ident, unitIdent),
          eq(telemetry.at, f.t.timestamp),
          gte(telemetry.receivedAt, judged.to),
        ),
      )
      .limit(1);
    if (!arrived) return true;
  }
  if (f.edge === 'start') {
    const [own] = await db
      .select({ receivedAt: telemetry.receivedAt })
      .from(telemetry)
      .where(and(eq(telemetry.ident, unitIdent), eq(telemetry.at, f.t.timestamp)))
      .limit(1);
    const ownReceived = own?.receivedAt ?? null;
    const live = await db
      .select({ at: alertFiring.at })
      .from(alertFiring)
      .where(
        and(
          mine(alertFiring),
          eq(alertFiring.edge, 'start'),
          eq(alertFiring.status, 'fired'),
          lte(alertFiring.at, f.t.timestamp),
          judged.from ? gte(alertFiring.at, judged.from) : undefined,
        ),
      );
    for (const one of live) {
      if (await sameEpisode(row, f, one.at)) return true;
      const ended = await db
        .select({ end: interval.end })
        .from(interval)
        .where(
          and(
            eq(interval.vehicleId, f.t.vehicleId),
            eq(interval.type, alertSlug(row.id)),
            eq(interval.partitionKey, f.place?.zoneId ?? ''),
            lte(interval.begin, one.at),
            gte(interval.end, one.at),
            lte(interval.end, f.t.timestamp),
          ),
        );
      /// A told start at this very moment is this start under another key.
      const gone =
        ended.length === 0 &&
        one.at < f.t.timestamp &&
        (await allArrived(row, unitIdent, one.at, f.t.timestamp, ownReceived));
      let open = !gone;
      for (const { end } of ended) {
        if (await endKnown(row, f, unitIdent, end, ownReceived)) {
          open = false;
          break;
        }
      }
      if (open) return true;
    }
    return false;
  }
  if (start?.status === 'late' && !start.pulled) return true;
  const since = start?.at ?? beganAt(f) ?? f.t.timestamp;
  const [ended] = await db
    .select({ id: alertFiring.id })
    .from(alertFiring)
    .where(and(mine(alertFiring), eq(alertFiring.edge, 'end'), gte(alertFiring.at, since)))
    .limit(1);
  return ended !== undefined;
}

/// Whether the episode `f` starts already held at `told`. The engine has written the chunk by now, so
/// that episode is a stored interval or, when no message has ended it yet, the calculator's open state.
async function sameEpisode(row: AlertRow, f: Firing, told: Date): Promise<boolean> {
  const partition = f.place?.zoneId ?? '';
  const [held] = await db
    .select({ end: interval.end })
    .from(interval)
    .where(
      and(
        eq(interval.vehicleId, f.t.vehicleId),
        eq(interval.type, alertSlug(row.id)),
        eq(interval.partitionKey, partition),
        lte(interval.begin, told),
        gte(interval.end, f.t.timestamp),
      ),
    )
    .limit(1);
  if (held) return true;
  const [kept] = await db
    .select({ state: calcState.state })
    .from(calcState)
    .where(
      and(
        eq(calcState.deviceKey, f.t.vehicleId),
        eq(calcState.name, `${STATES}${alertSlug(row.id)}`),
      ),
    )
    .limit(1);
  const openedAt = (kept?.state as Partitioned | undefined)?.[partition]?.openedAt;
  return openedAt !== undefined && Date.parse(openedAt) <= told.getTime();
}

/// Whether every message the alert's thread reads between two moments arrived no later than
/// `ownReceived`; one without a receipt time leaves it unknown.
async function allArrived(
  row: AlertRow,
  unitIdent: string,
  after: Date,
  before: Date,
  ownReceived: Date | null,
): Promise<boolean> {
  if (!ownReceived) return false;
  const [later] = await db
    .select({ at: telemetry.at })
    .from(telemetry)
    .where(
      and(
        eq(telemetry.ident, unitIdent),
        gt(telemetry.at, after),
        lt(telemetry.at, before),
        isHeard(row) ? stampedInTime : placedFix,
        or(isNull(telemetry.receivedAt), gt(telemetry.receivedAt, ownReceived)),
      ),
    )
    .limit(1);
  return later === undefined;
}

/// Whether the live feed could know the episode ended at `end` when the new start's message
/// arrived: the first message after `end` that the alert reads either does not exist, or arrived no
/// later than that start's message. Rows without receipt times stay unknown, as does a heard span
/// longer than the configured limit.
async function endKnown(
  row: AlertRow,
  f: Firing,
  unitIdent: string,
  end: Date,
  ownReceived: Date | null,
): Promise<boolean> {
  if (!ownReceived) return false;
  if (!isHeard(row)) {
    const [first] = await db
      .select({ receivedAt: telemetry.receivedAt })
      .from(telemetry)
      .where(
        and(
          eq(telemetry.ident, unitIdent),
          gt(telemetry.at, end),
          lt(telemetry.at, f.t.timestamp),
          placedFix,
        ),
      )
      .orderBy(asc(telemetry.at))
      .limit(1);
    if (!first) return true;
    return first.receivedAt !== null && first.receivedAt <= ownReceived;
  }
  const most = limits.units.judgedSpanMessages;
  const rows = await db
    .select(columns(telemetry))
    .from(telemetry)
    .where(
      and(
        eq(telemetry.ident, unitIdent),
        gt(telemetry.at, end),
        lt(telemetry.at, f.t.timestamp),
        stampedInTime,
      ),
    )
    .orderBy(asc(telemetry.at))
    .limit(most + 1);
  /// A span past the limit cannot be judged without reading more than the limit allows: keep the
  /// live start open and do not notify again.
  if (rows.length > most) return false;
  if (rows.length === 0) return true;
  const entry = {
    vehicleId: f.t.vehicleId,
    organizationId: f.t.vehicleId,
    messages: heardRows(rows.map((one) => toRow(one))).map((message) => ({
      ...message,
      deviceId: f.t.vehicleId,
    })),
  };
  const { decisionInputs } = await import('../ingest/index.js');
  const [read] = await decisionInputs([entry], new Map([[f.t.vehicleId, [row]]]));
  const first = (read?.messages ?? []).findIndex((message) => alertHears(row, message));
  if (first < 0) return true;
  const received = rows[first]?.receivedAt;
  return received != null && received <= ownReceived;
}
