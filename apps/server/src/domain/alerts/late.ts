// Whether what a late firing was made from is fresh enough to pull a clip or still: the live ingest
// path has just stored its rows, so they are fresh without asking. A recompute over old history (an
// edited sensor, a learned protocol) checks the source row's `received_at`, the gateway's clock:
// its rows arrived long ago, so it pulls nothing for old episodes. A held batch delivered now is
// fresh on the live path; one that goes through a recompute still has its old `received_at` and
// gets no clip. Event moments have other writers besides ingest, so their callers say which check
// applies.
import { and, gte, inArray, lte } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { db } from '../../db/client.js';
import type { AlertRow } from '../../db/schema.js';
import { event, telemetry } from '../../db/schema.js';
import type { Firing } from './fire.js';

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
