// Whether what a late firing was made from has just arrived: a clip or still is pulled only off an
// engine transition's telemetry row or an event whose own row arrived within the latest window.
// This keeps a recompute over old history (an edited sensor, a learned protocol) from pulling
// footage for old episodes: its rows arrived long ago, even though it derives those episodes again.
import { and, gte, inArray, lte } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { db } from '../../db/client.js';
import type { AlertRow } from '../../db/schema.js';
import { event, telemetry } from '../../db/schema.js';
import type { Firing } from './fire.js';

/// The late firings of this batch whose source row just arrived, read in one query per source table.
export async function freshLate(
  firings: Firing[],
  alerts: Map<string, AlertRow>,
  units: Map<string, { ident: string }>,
  heardOf: (f: Firing) => Date,
  now: Date,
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
    /// parameters. Only what just arrived comes back, so an old history answers nothing.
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
