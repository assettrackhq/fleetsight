// Whether what a late firing was made from is fresh enough to pull a clip or still: the live ingest
// path has just stored its rows, so they are fresh without asking. A recompute over old history (an
// edited sensor, a learned protocol) checks the source row's `received_at`, the gateway's clock:
// its rows arrived long ago, so it pulls nothing for old episodes. A held batch delivered now is
// fresh on the live path; one that goes through a recompute still has its old `received_at` and
// gets no clip. Event moments have other writers besides ingest, so their callers say which check
// applies.
import { and, gte, inArray, lte, sql } from 'drizzle-orm';
import { type SweepRun, sweepRunStart } from '../../adapters/engine/index.js';
import { limits } from '../../config/limits.js';
import { db } from '../../db/client.js';
import type { AlertRow } from '../../db/schema.js';
import { alertFiring, event, telemetry } from '../../db/schema.js';
import type { Firing } from './fire.js';
import { beganAt } from './status.js';

/// The late firings of this batch allowed to pull footage: all of them on the live path, or those
/// whose source row arrived within the latest window, read in one query per source table.
export async function freshLate(
  firings: Firing[],
  alerts: Map<string, AlertRow>,
  units: Map<string, { ident: string }>,
  heardOf: (f: Firing) => Date,
  now: Date,
  checkReceivedAt: boolean,
): Promise<Set<Firing>> {
  const needed = firings.filter((f) => {
    const row = alerts.get(f.alertId);
    return (
      f.origin !== undefined &&
      row?.enabled === true &&
      units.has(f.t.vehicleId) &&
      row.edges.includes(f.edge) &&
      !(row.activeTo && f.t.timestamp >= row.activeTo) &&
      row.actions.some((a) => a.kind === 'video' || a.kind === 'image') &&
      now.getTime() - heardOf(f).getTime() > limits.firings.latest
    );
  });
  if (!checkReceivedAt) return new Set(needed);
  return await freshArrivals(
    needed,
    new Map([...units].map(([id, unit]) => [id, unit.ident])),
    now,
  );
}

/// Which ends a sweep closed may have been held behind a recompute: an end whose unit had a pending
/// recompute asked no later than the first successful sweep that would have closed it, and whose
/// episode has a fired start with no end firing (any status) of the same alert, unit and zone written
/// at or after that start. The cadence runs back from the last successful sweep, but never before
/// `since`, the first sweep of the current uninterrupted run: a failed or missed sweep cannot make a
/// closing sweep that never ran. A waiting full recompute also carries the last run before a missed
/// sweep reset the current one, for reconstructed closes no later than that run's last sweep; the
/// current run covers later closes. An end whose recompute was asked after the first actual closing
/// sweep, or a legacy row without an ask time, is not held back. `sweep`, when given, is the current
/// sweep's evidence before runSweeps persists it. One bounded read covers both edges, from the
/// earliest beginning to now; the end being written in this batch is not in the table yet and does
/// not disqualify its own start.
export type SweepEvidence = { since: Date; runs?: ReadonlyMap<string, SweepRun> };
export async function waitedSweeps(
  ends: Firing[],
  now: Date,
  askedAt: Map<string, Date>,
  baseAt: (f: Firing) => number,
  lastSweep: number,
  sweep?: SweepEvidence,
): Promise<Set<Firing>> {
  if (ends.length === 0) return new Set();
  const every = limits.units.sweepEvery;
  const since = sweep?.since.getTime() ?? (await sweepRunStart(new Date(lastSweep))).getTime();
  const closingSweep = (base: number) =>
    Math.max(since, lastSweep - Math.floor((lastSweep - base) / every) * every);
  const closeOf = (f: Firing) => {
    const base = baseAt(f);
    let close = closingSweep(base);
    const prior = sweep?.runs?.get(f.t.vehicleId);
    if (!prior) return close;
    const at = Date.parse(prior.at);
    const runSince = Date.parse(prior.since);
    if (Number.isNaN(at) || Number.isNaN(runSince) || base > at) return close;
    const earlier = Math.max(runSince, at - Math.floor((at - base) / every) * every);
    if (earlier <= at) close = Math.min(close, earlier);
    return close;
  };
  const candidates = ends.filter((f) => {
    const asked = askedAt.get(f.t.vehicleId);
    const base = baseAt(f);
    const close = closeOf(f);
    return asked !== undefined && close - base <= limits.firings.latest && asked.getTime() <= close;
  });
  if (candidates.length === 0) return new Set();
  const from = new Date(
    Math.min(...candidates.map((f) => (beganAt(f) ?? f.t.timestamp).getTime())),
  );
  const rows = await db
    .select({
      alertId: alertFiring.alertId,
      vehicleId: alertFiring.vehicleId,
      edge: alertFiring.edge,
      status: alertFiring.status,
      at: alertFiring.at,
      zoneId: sql<string | null>`${alertFiring.trigger} ->> 'zoneId'`,
    })
    .from(alertFiring)
    .where(
      and(
        inArray(alertFiring.alertId, [...new Set(candidates.map((f) => f.alertId))]),
        inArray(alertFiring.vehicleId, [...new Set(candidates.map((f) => f.t.vehicleId))]),
        inArray(alertFiring.edge, ['start', 'end']),
        gte(alertFiring.at, from),
        lte(alertFiring.at, now),
      ),
    );
  return new Set(
    candidates.filter((f) => {
      const began = beganAt(f)?.getTime() ?? 0;
      const mine = (r: (typeof rows)[number]) =>
        r.alertId === f.alertId &&
        r.vehicleId === f.t.vehicleId &&
        (!f.place?.zoneId || r.zoneId === f.place.zoneId);
      return rows.some(
        (s) =>
          mine(s) &&
          s.edge === 'start' &&
          s.status === 'fired' &&
          s.at.getTime() >= began &&
          s.at.getTime() <= f.t.timestamp.getTime() &&
          !rows.some((e) => mine(e) && e.edge === 'end' && e.at.getTime() >= s.at.getTime()),
      );
    }),
  );
}

async function freshArrivals(
  firings: Firing[],
  identOf: Map<string, string>,
  now: Date,
): Promise<Set<Firing>> {
  if (firings.length === 0) return new Set();
  const since = new Date(now.getTime() - limits.firings.latest);
  const eventIds = [
    ...new Set(firings.flatMap((f) => (f.origin?.kind === 'event' ? [f.origin.eventId] : []))),
  ];
  const idents = new Set<string>();
  const moments: number[] = [];
  for (const f of firings) {
    const ident = identOf.get(f.t.vehicleId);
    if (f.origin?.kind !== 'transition' || ident === undefined) continue;
    idents.add(ident);
    moments.push(f.t.timestamp.getTime());
  }
  const freshEvents = new Set<string>();
  const freshTelemetry = new Set<string>();
  if (eventIds.length > 0) {
    const rows = await db
      .select({ id: event.id })
      .from(event)
      .where(and(inArray(event.id, eventIds), gte(event.receivedAt, since)));
    for (const row of rows) freshEvents.add(row.id);
  }
  if (moments.length > 0) {
    /// By span, not one term per moment: a recompute may bring more moments than a query has
    /// parameters. Only rows received within the latest window come back, so old history answers
    /// nothing.
    const [first, last] = moments.reduce(
      ([low, high], at) => [Math.min(low, at), Math.max(high, at)],
      [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY],
    );
    const rows = await db
      .select({ ident: telemetry.ident, at: telemetry.at })
      .from(telemetry)
      .where(
        and(
          inArray(telemetry.ident, [...idents]),
          gte(telemetry.at, new Date(first)),
          lte(telemetry.at, new Date(last)),
          gte(telemetry.receivedAt, since),
        ),
      );
    for (const row of rows) freshTelemetry.add(`${row.ident}\u0000${row.at.getTime()}`);
  }
  return new Set(
    firings.filter((f) => {
      if (f.origin?.kind === 'event') return freshEvents.has(f.origin.eventId);
      if (f.origin?.kind !== 'transition') return false;
      const ident = identOf.get(f.t.vehicleId);
      return ident !== undefined && freshTelemetry.has(`${ident}\u0000${f.t.timestamp.getTime()}`);
    }),
  );
}
