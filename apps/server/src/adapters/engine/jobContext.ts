// The engine's job-side port onto this install's database: which units exist, their stored telemetry,
// and the interval rows a recompute may remove.
import { and, asc, eq, gt, gte, lt, lte, ne, sql } from 'drizzle-orm';
import type { JobContext, Silence, TelemetryRow } from 'fleet-telematics-engine';
import { limits } from '../../config/limits.js';
import { changed, columns, db, rowsOf } from '../../db/client.js';
import type { Row } from '../../db/schema/shared.js';
import { interval, telemetry, vehicle } from '../../db/schema.js';
import { engineContext, TENANT } from './context.js';

type TelemetrySelect = Pick<
  Row<typeof telemetry>,
  | 'ident'
  | 'at'
  | 'lat'
  | 'lon'
  | 'speedKmh'
  | 'headingDeg'
  | 'acc'
  | 'odometerKm'
  | 'altitudeM'
  | 'satellites'
  | 'rssi'
>;

/// A row of the lateral read, in the database's own names.
interface LatestRow {
  ident: string;
  at: Date | string;
  lat: number;
  lon: number;
  speed_kmh: number;
  heading_deg: number;
  acc: boolean;
  odometer_km: number;
  altitude_m: number;
  satellites: number;
  rssi: number;
}

/**
 * Our row in the engine's vocabulary. The engine names a few channels this box has no device for,
 * so those stay null rather than inventing a zero the calculators would trust.
 */
function toRow(row: TelemetrySelect): TelemetryRow {
  return {
    ident: row.ident,
    timestamp: row.at.toISOString(),
    lat: row.lat,
    lon: row.lon,
    speed: row.speedKmh,
    course: row.headingDeg,
    ignition: row.acc ? 1 : 0,
    fuel_level: null,
    /// The column stores a unit that sent no odometer as zero, which the trip would read as a reading.
    mileage: row.odometerKm || null,
    altitude: row.altitudeM,
    /// Zero as well for a unit that sent no count, which the engine's zones would read as no fix.
    satellites: row.satellites || null,
    hdop: null,
    gsm_signal: row.rssi,
    battery_voltage: null,
    external_voltage: null,
  };
}

export const jobContext: JobContext = {
  ...engineContext,

  devices: {
    /// One query: a vehicle with no ident has no telemetry to sweep, so it is not a device here.
    /// The column is NOT NULL, so "no ident" is the empty string a vehicle starts with.
    async tracked() {
      return (
        await db
          .select({ id: vehicle.id, ident: vehicle.ident })
          .from(vehicle)
          .where(ne(vehicle.ident, ''))
      ).map((row) => ({ deviceId: row.id, tenantId: TENANT, ident: row.ident }));
    },

    async get(deviceId) {
      const row = (
        await db.select({ id: vehicle.id }).from(vehicle).where(eq(vehicle.id, deviceId))
      )[0];
      return row ? { deviceId: row.id, tenantId: TENANT } : null;
    },

    /// note: our `vehicle.ident` never changes, so one window covers the whole range. A tracker
    /// moved from one vehicle to another would need real windows, and the gateway does not report
    /// a move today.
    async identWindows(deviceId, from, to) {
      const row = (
        await db.select({ ident: vehicle.ident }).from(vehicle).where(eq(vehicle.id, deviceId))
      )[0];
      if (!row?.ident) return [];
      return [{ ident: row.ident, from, to }];
    },
  },

  telemetry: {
    /// One query for the whole fleet: a lateral `limit 1` per ident walks the (ident, at) key
    /// backwards from the end and stops at the first row, where a peak per ident reads every row
    /// the unit ever sent. A message without a fix counts: the connectivity monitor reads only when
    /// the unit last spoke, and a unit with no GPS lock is still online.
    async latestPositions(idents) {
      // An empty array literal has no element type to cast.
      if (idents.length === 0) return new Map();

      const rows = await rowsOf<LatestRow>(sql`
        select t.ident, t.at, t.lat, t.lon, t.speed_kmh, t.heading_deg, t.acc, t.odometer_km,
          t.altitude_m, t.satellites, t.rssi
        from unnest(array[${sql.join(
          idents.map((ident) => sql`${ident}`),
          sql`, `,
        )}]::text[]) as i(ident)
        cross join lateral (
          select * from ${telemetry}
          where ${telemetry.ident} = i.ident
          order by ${telemetry.at} desc limit 1
        ) t`);

      return new Map(
        rows.map((row) => [
          row.ident,
          toRow({
            ident: row.ident,
            at: new Date(row.at),
            lat: row.lat,
            lon: row.lon,
            speedKmh: row.speed_kmh,
            headingDeg: row.heading_deg,
            acc: row.acc,
            odometerKm: row.odometer_km,
            altitudeM: row.altitude_m,
            satellites: row.satellites,
            rssi: row.rssi,
          }),
        ]),
      );
    },

    /// One query for the whole fleet, each ident read forward along the (ident, at) key from its
    /// own date. Any message ends a silence, with a fix or without.
    async silences(after, atLeastS) {
      if (after.size === 0) return new Map();
      const idents = sql.join(
        [...after.keys()].map((ident) => sql`${ident}`),
        sql`, `,
      );
      const froms = sql.join(
        [...after.values()].map((from) => sql`${from.toISOString()}`),
        sql`, `,
      );

      const rows = await rowsOf<{ ident: string; begin: Date | string; end: Date | string }>(sql`
        select ident, previous as begin, at as end from (
          select t.ident, t.at, lag(t.at) over (partition by t.ident order by t.at) as previous
          from unnest(array[${idents}]::text[], array[${froms}]::timestamptz[]) as a(ident, after)
          join ${telemetry} t on t.ident = a.ident and t.at >= a.after
        ) gaps
        where previous is not null and at - previous >= make_interval(secs => ${atLeastS})
        order by ident, previous`);

      const found = new Map<string, Silence[]>();
      for (const row of rows) {
        const silence = { begin: new Date(row.begin), end: new Date(row.end) };
        const list = found.get(row.ident);
        if (list) list.push(silence);
        else found.set(row.ident, [silence]);
      }
      return found;
    },

    /// The right edge is exclusive, so two adjacent windows never share a row.
    async range(ident, from, to) {
      return (
        await db
          .select(columns(telemetry))
          .from(telemetry)
          .where(
            and(
              eq(telemetry.ident, ident),
              eq(telemetry.valid, true),
              gte(telemetry.at, from),
              lt(telemetry.at, to),
            ),
          )
          .orderBy(asc(telemetry.at))
      ).map(toRow);
    },
  },

  intervals: {
    ...engineContext.intervals,

    /// Every interval row on this box is engine-written, so the whole window goes. The name keeps
    /// the engine's promise open for the day an event-derived interval needs to survive.
    async removeEngineWritten(deviceId, from, to) {
      return changed(
        await db
          .delete(interval)
          .where(
            and(
              eq(interval.vehicleId, deviceId),
              gte(interval.begin, from),
              lt(interval.begin, to),
            ),
          ),
      );
    },
  },
};

/// A recompute's read of a unit's stored fixes, a chunk at a time and oldest first: from `from` on,
/// or after it once a chunk has ended there, at most `most` of them. A unit has one fix per moment.
export const storedFixes = {
  async chunk(ident: string, from: Date, after: boolean, most: number): Promise<TelemetryRow[]> {
    return (
      await db
        .select(columns(telemetry))
        .from(telemetry)
        .where(
          and(
            eq(telemetry.ident, ident),
            eq(telemetry.valid, true),
            after ? gt(telemetry.at, from) : gte(telemetry.at, from),
          ),
        )
        .orderBy(asc(telemetry.at))
        .limit(most)
    ).map(toRow);
  },
};

/// A message stamped further ahead of its own receipt than a clock may run. Judged against the time
/// it arrived, so it stays wrong once this server's clock passes its stamp. Older messages have no such time.
export const stampedInTime = sql`(${telemetry.receivedAt} is null or ${telemetry.at} <= ${telemetry.receivedAt} + make_interval(secs => ${limits.units.fixAhead / 1000}))`;

/// The heard thread's read: every stored message, with a fix or without, up to `until` when given.
export const storedMessages = {
  async chunk(
    ident: string,
    from: Date,
    after: boolean,
    most: number,
    until?: Date,
  ): Promise<TelemetryRow[]> {
    return (
      await db
        .select(columns(telemetry))
        .from(telemetry)
        .where(
          and(
            eq(telemetry.ident, ident),
            after ? gt(telemetry.at, from) : gte(telemetry.at, from),
            until ? lte(telemetry.at, until) : undefined,
            stampedInTime,
          ),
        )
        .orderBy(asc(telemetry.at))
        .limit(most)
    ).map(toRow);
  },
};

export type AlertEndScope = { vehicleId: string; types: string[]; since: Date };

/// The newest closed interval end per unit and alert type, in one query for the units' heard
/// alerts, keeping only ends at or after each unit's lower bound.
export async function closedAlertEnds(
  scopes: AlertEndScope[],
): Promise<Map<string, Map<string, Date>>> {
  const wanted = scopes.flatMap((scope) =>
    [...new Set(scope.types)].map((type) => ({
      vehicleId: scope.vehicleId,
      type,
      since: scope.since,
    })),
  );
  if (wanted.length === 0) return new Map();
  const values = sql.join(
    wanted.map(
      (one) =>
        sql`(${one.vehicleId}::text, ${one.type}::text, ${one.since.toISOString()}::timestamptz)`,
    ),
    sql`, `,
  );
  const rows = await rowsOf<{ vehicle_id: string; type: string; latest_end: Date | string }>(sql`
    select i.vehicle_id, i.type, max(i.end) as latest_end
    from (values ${values}) as wanted(vehicle_id, type, since)
    join ${interval} i
      on i.vehicle_id = wanted.vehicle_id
      and i.type = wanted.type
      and i.end >= wanted.since
    group by i.vehicle_id, i.type`);
  const out = new Map<string, Map<string, Date>>();
  for (const row of rows) {
    let byType = out.get(row.vehicle_id);
    if (!byType) {
      byType = new Map();
      out.set(row.vehicle_id, byType);
    }
    byType.set(row.type, new Date(row.latest_end));
  }
  return out;
}

/// The last message of any kind before a moment, or at it when `inclusive`.
export async function lastMessageBefore(
  ident: string,
  at: Date,
  inclusive = false,
): Promise<Date | undefined> {
  const rows = await rowsOf<{ at: Date | string }>(sql`
    select recent.at from (
      select ${telemetry.at} as at, ${stampedInTime} as in_time
      from ${telemetry}
      where ${telemetry.ident} = ${ident}
        ${inclusive ? sql`and ${telemetry.at} <= ${at}` : sql`and ${telemetry.at} < ${at}`}
      order by ${telemetry.at} desc
      limit ${limits.units.inTimeLookback}
    ) recent
    where recent.in_time
    order by recent.at desc
    limit 1`);
  const row = rows[0];
  return row?.at === undefined ? undefined : new Date(row.at);
}
