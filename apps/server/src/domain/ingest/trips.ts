// The trip list of a unit's day and the map track of a window.
import { GRAMS_PER_KG } from '@fleetsight/contract';
import { and, asc, eq, gte, lt, lte, type SQL, sql } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { HOUR_MS } from '../../config/time.js';
import { columns, db, rowsOf } from '../../db/client.js';
import { interval, telemetry, tripComment, tripNote } from '../../db/schema.js';
import { daySpan } from '../../reports/day.js';
import type { Actor } from '../core/index.js';
import { addressesAt, atomically, lockKey } from '../core/index.js';
import { driversAt } from '../drivers/index.js';
import { installZone } from '../settings/index.js';
import { zoneNamesAt } from '../zones/index.js';
import { counter } from './metrics.js';
import { identOf } from './sensors.js';
import { addTripLine } from './tripThread.js';

/**
 * The addresses where each span began (first valid position at or after it) and ended (last at or
 * before it): one lookup of the positions for all of them, and one of the address cache. A spot in
 * one of the unit's zones says the zone's name first.
 */
async function placesAt(
  unitId: string,
  ident: string,
  spans: { begin: Date; end: Date }[],
): Promise<{ from: string | null; to: string | null }[]> {
  if (spans.length === 0) return [];
  const stamps = (pick: (span: { begin: Date; end: Date }) => Date) =>
    sql.join(
      spans.map((span) => sql`${pick(span).toISOString()}::timestamptz`),
      sql`, `,
    );
  const fix = (compare: SQL, order: SQL) => sql`(
    select ${telemetry.lat} as lat, ${telemetry.lon} as lon from ${telemetry}
    where ${telemetry.ident} = ${ident} and ${telemetry.valid} and ${compare}
    order by ${telemetry.at} ${order} limit 1)`;
  const found = await rowsOf<{
    first_lat: number | null;
    first_lon: number | null;
    last_lat: number | null;
    last_lon: number | null;
  }>(sql`
    select f.lat as first_lat, f.lon as first_lon, l.lat as last_lat, l.lon as last_lon
    from unnest(array[${stamps((span) => span.begin)}], array[${stamps((span) => span.end)}])
      with ordinality as span(began, ended, i)
    left join lateral ${fix(sql`${telemetry.at} >= span.began`, sql`asc`)} f on true
    left join lateral ${fix(sql`${telemetry.at} <= span.ended`, sql`desc`)} l on true
    order by span.i`);
  /// A span with no position round it is asked for as a spot that is not one, which reads as null.
  const spot = (lat: number | null, lon: number | null) => ({
    lat: lat ?? Number.NaN,
    lon: lon ?? Number.NaN,
  });
  const spots = found.flatMap((row) => [
    spot(row.first_lat, row.first_lon),
    spot(row.last_lat, row.last_lon),
  ]);
  const [addresses, zones] = await Promise.all([addressesAt(spots), zoneNamesAt(unitId, spots)]);
  const named = (i: number) =>
    [zones[i], addresses[i]].filter((part) => part != null && part !== '').join(', ') || null;
  return found.map((_, i) => ({ from: named(2 * i), to: named(2 * i + 1) }));
}

/// `withDrivers` is the caller's right to read drivers: without it every trip says nobody, so a
/// viewer or a key learns nothing of who drove.
type TripReading = { withDrivers: boolean };

/** The unit's trips beginning on `day` in the install's zone; `null` when no such unit. */
export async function tripsOfDay(id: string, day: string, reading: TripReading) {
  const { start, end } = daySpan(day, await installZone());
  return await tripsBetween(id, start, end, reading);
}

/** The unit's trips beginning in [start, end); `null` when no such unit. The driver of each is
 * resolved from the assignments at its start on every read, never stored on the trip. */
export async function tripsBetween(id: string, start: number, end: number, reading: TripReading) {
  const ident = await identOf(id);
  if (!ident) return null;

  const rows = await db
    .select(columns(interval))
    .from(interval)
    .where(
      and(
        eq(interval.vehicleId, id),
        eq(interval.type, 'trip'),
        gte(interval.begin, new Date(start)),
        lt(interval.begin, new Date(end)),
      ),
    )
    .orderBy(asc(interval.begin));

  /// To the end of the last trip, not of the window: a trip that crosses midnight idles after it.
  const idleUntil = Math.max(end, ...rows.map((row) => row.end.getTime()));
  const idleRows = await db
    .select({ begin: interval.begin, end: interval.end })
    .from(interval)
    .where(
      and(
        eq(interval.vehicleId, id),
        eq(interval.type, 'idle'),
        gte(interval.begin, new Date(start)),
        lt(interval.begin, new Date(idleUntil)),
      ),
    );

  const purposes = new Map(
    (
      await db
        .select(columns(tripNote))
        .from(tripNote)
        .where(
          and(
            eq(tripNote.vehicleId, id),
            gte(tripNote.begin, new Date(start)),
            lt(tripNote.begin, new Date(end)),
          ),
        )
    ).map((n) => [n.begin.getTime(), n.purpose]),
  );
  /// Oldest first, so the map keeps each trip's latest note.
  const notes = new Map(
    (
      await db
        .select({ begin: tripComment.begin, body: tripComment.body })
        .from(tripComment)
        .where(
          and(
            eq(tripComment.vehicleId, id),
            eq(tripComment.kind, 'comment'),
            gte(tripComment.begin, new Date(start)),
            lt(tripComment.begin, new Date(end)),
          ),
        )
        .orderBy(asc(tripComment.at), asc(tripComment.id))
    ).map((n) => [n.begin.getTime(), n.body]),
  );

  const [places, driven] = await Promise.all([
    placesAt(id, ident, rows),
    reading.withDrivers
      ? driversAt(
          id,
          rows.map((row) => row.begin),
        )
      : new Map(),
  ]);
  return rows.map((row, i) => ({
    id: row.id,
    begin: row.begin.toISOString(),
    end: row.end.toISOString(),
    distanceKm: counter(row.metrics, 'distance'),
    maxSpeedKmh: counter(row.metrics, 'maxSpeed'),
    avgSpeedKmh: averageKmh(counter(row.metrics, 'distance'), row.begin, row.end),
    idleMs: idleRows
      .filter((idle) => idle.begin >= row.begin && idle.begin < row.end)
      .reduce((sum, idle) => sum + (idle.end.getTime() - idle.begin.getTime()), 0),
    startAddress: places[i]?.from ?? null,
    endAddress: places[i]?.to ?? null,
    /// Estimated from the distance alone, at the install's one rate for every unit.
    co2Kg: Math.round(counter(row.metrics, 'distance') * limits.trips.co2GramsPerKm) / GRAMS_PER_KG,
    purpose: purposes.get(row.begin.getTime()) ?? null,
    note: notes.get(row.begin.getTime()) ?? null,
    driver: driven.get(row.begin.toISOString()) ?? null,
  }));
}

/// Distance over time, as a logbook reads it. A mean of the speed samples is not: a unit reports
/// more often on the move than at a light, so the samples overweight the fast stretches.
function averageKmh(distanceKm: number, begin: Date, end: Date): number {
  const hours = (end.getTime() - begin.getTime()) / HOUR_MS;
  return hours > 0 ? Math.round((distanceKm / hours) * 10) / 10 : 0;
}

/**
 * The valid fixes of a window, oldest first; `null` when no such unit. The window is open — a map
 * is asked about a month as readily as an hour — so the bound is on the fixes, and past it the
 * window is thinned rather than cut short: a line that stops halfway is the wrong journey, while
 * every second fix of the same journey is still that journey.
 */
export async function trackBetween(id: string, from: number, to: number) {
  const ident = await identOf(id);
  if (!ident) return null;

  const window = and(
    eq(telemetry.ident, ident),
    eq(telemetry.valid, true),
    gte(telemetry.at, new Date(from)),
    lte(telemetry.at, new Date(to)),
  );
  /// Every n-th fix by time, numbered in SQL so a long trip is never read whole into memory. The
  /// count rides on the same pass, as the stride is only known once the window has been counted.
  const numbered = db
    .select({
      at: telemetry.at,
      lat: telemetry.lat,
      lon: telemetry.lon,
      speedKmh: telemetry.speedKmh,
      n: sql<number>`row_number() over (order by ${telemetry.at})`.as('n'),
      found: sql<number>`count(*) over ()`.as('found'),
    })
    .from(telemetry)
    .where(window)
    .as('numbered');

  return (
    await db
      .select({
        at: numbered.at,
        lat: numbered.lat,
        lon: numbered.lon,
        speedKmh: numbered.speedKmh,
      })
      .from(numbered)
      .where(
        sql`(${numbered.n} - 1) % ((${numbered.found} + ${limits.trips.trackRows} - 1) / ${limits.trips.trackRows}) = 0`,
      )
      .orderBy(asc(numbered.at))
      .limit(limits.trips.trackRows)
  ).map((point) => ({
    at: point.at.toISOString(),
    position: { latitude: point.lat, longitude: point.lon, speed: point.speedKmh },
  }));
}

export const PURPOSES = ['business', 'private'] as const;

/**
 * Says what a trip was for. The trip is named by its unit and the moment it began; `null` when the
 * unit has no trip beginning then. A change joins the trip's thread, so its Activity says who set it.
 */
export async function setTripPurpose(
  id: string,
  begin: Date,
  purpose: (typeof PURPOSES)[number] | null,
  actor: Actor,
) {
  const trip = (
    await db
      .select({ id: interval.id })
      .from(interval)
      .where(and(eq(interval.vehicleId, id), eq(interval.type, 'trip'), eq(interval.begin, begin)))
  )[0];
  if (!trip) return null;
  /// The note and its Activity line change together, and of two changes at once the second reads
  /// what the first wrote, so the thread records each change once.
  return atomically(async () => {
    await lockKey(`trip-note:${id}:${begin.toISOString()}`);
    const before = (
      await db
        .select(columns(tripNote))
        .from(tripNote)
        .where(and(eq(tripNote.vehicleId, id), eq(tripNote.begin, begin)))
    )[0];
    const row = { purpose, byName: actor.name, updatedAt: new Date() };
    await db
      .insert(tripNote)
      .values({ vehicleId: id, begin, ...row })
      .onConflictDoUpdate({ target: [tripNote.vehicleId, tripNote.begin], set: row });
    if ((before?.purpose ?? null) !== purpose)
      await addTripLine(id, begin, actor, purpose ?? '', 'purpose');
    return { purpose };
  });
}
