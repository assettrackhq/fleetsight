// The fleet's sources over this install's Postgres tables, written as plain SQL through an executor
// the install hands in, so nothing here opens a database or knows which driver runs it.
import {
  cameraHealthOf,
  dayIn,
  daySpan,
  HOUR_MS,
  SECOND_MS,
  sensedCamera,
  shiftDay,
} from '@routly/contract';
import { type Loader, type Raw, type Scope, type Unit, unitRows } from '../engine/index.js';
import type { FleetSource } from './catalog.js';
import { at, ms } from './epoch.js';
import { eventRows } from './events.js';
import { type Addresses, stopRows } from './stops.js';
import { withTripZones, zoneVisitRows } from './zones.js';

export type Query = (sql: string, params: unknown[]) => Promise<Raw[]>;

/// Placeholders $1…$n, one per id.
const marks = (ids: string[]) => ids.map((_, at) => `$${at + 1}`).join(', ');
/// A moment as the engine counts it, epoch milliseconds.
/// The window's bounds follow the ids, as `[...ids, start, end]` puts them.
const within = (column: string, ids: string[]) =>
  `${column} >= ${at(ids.length + 1)} and ${column} < ${at(ids.length + 2)}`;

/// The interval's metrics column comes back as JSON text; a calculator whose counter did not fire
/// left the key out, so a missing name reads as zero.
function counter(metrics: unknown, name: string): number {
  const parsed = typeof metrics === 'string' ? JSON.parse(metrics) : metrics;
  const value = parsed?.[name];
  return typeof value === 'number' ? value : 0;
}

/** The first index whose value is >= at, so [lowerBound(a, from), lowerBound(a, to)) is the span. */
function lowerBound(sorted: number[], at: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid]! < at) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function grouped<T>(
  rows: Raw[],
  key: (row: Raw) => string,
  value: (row: Raw) => T,
): Map<string, T[]> {
  const by = new Map<string, T[]>();
  for (const row of rows) {
    const list = by.get(key(row)) ?? [];
    list.push(value(row));
    by.set(key(row), list);
  }
  return by;
}

/// One row per trip and one per idle, never raw telemetry. An overlap counts its time, distance,
/// idle and events inside the window. It stays one row, filed on its clipped start day.
async function trips(query: Query, { ids, start, end, zone }: Scope): Promise<Raw[]> {
  const spans = await query(
    `select vehicle_id as "unitId", type, severity, ${ms('"begin"')} as "begin", ${ms('"end"')} as "end",
        metrics from "interval"
      where vehicle_id in (${marks(ids)}) and type in ('trip', 'idle')
        and "begin" < ${at(ids.length + 2)}
        and "end" > ${at(ids.length + 1)}
      order by "interval"."begin"`,
    [...ids, start, end],
  );
  const events = await query(
    `select vehicle_id as "unitId", ${ms('occurred_at')} as at from event
      where vehicle_id in (${marks(ids)}) and ${within('occurred_at', ids)}`,
    [...ids, start, end],
  );

  const timesBy = grouped(
    events,
    (one) => String(one.unitId),
    (one) => Number(one.at),
  );
  for (const times of timesBy.values()) times.sort((a, b) => a - b);

  /// Prefix sums, so a trip's idle is two binary searches and a subtraction rather than a scan.
  const idleRuns = new Map<string, { starts: number[]; prefix: number[] }>();
  const idlesBy = grouped(
    spans.filter((span) => span.type === 'idle'),
    (span) => String(span.unitId),
    (span) => ({ begin: Number(span.begin), end: Number(span.end) }),
  );
  for (const [unitId, list] of idlesBy) {
    list.sort((a, b) => a.begin - b.begin);
    const starts: number[] = [];
    const prefix: number[] = [0];
    for (const idle of list) {
      starts.push(idle.begin);
      prefix.push(prefix[prefix.length - 1]! + (idle.end - idle.begin));
    }
    idleRuns.set(unitId, { starts, prefix });
  }

  const routes = new Map<Raw, string>();
  const rows = spans.map((span): Raw => {
    const unitId = String(span.unitId);
    const began = Number(span.begin);
    const ended = Number(span.end);
    const from = Math.max(began, start);
    const to = Math.min(ended, end);
    const inside = ended > began ? Math.max(0, to - from) : 0;
    const share = ended > began ? inside / (ended - began) : 1;
    const row: Raw = {
      unitId,
      day: dayIn(from, zone),
      kind: span.type,
      severity: span.severity,
      began,
      ended,
      /// Internal clipped bounds keep temporal attribution on the same interval as these measures.
      begin: from,
      end: to,
      distanceKm: counter(span.metrics, 'distance') * share,
      durationMin: inside,
      maxSpeedKmh: counter(span.metrics, 'maxSpeed'),
    };
    if (span.type !== 'trip') return row;

    const run = idleRuns.get(unitId);
    row.idleMin = run
      ? (run.prefix[lowerBound(run.starts, ended)]! - run.prefix[lowerBound(run.starts, began)]!) *
        share
      : 0;
    const times = timesBy.get(unitId) ?? [];
    const eventTimes = times.slice(lowerBound(times, from), lowerBound(times, to));
    row.eventTimes = eventTimes;
    row.events = eventTimes.length;
    const parsed = typeof span.metrics === 'string' ? JSON.parse(span.metrics) : span.metrics;
    if (typeof parsed?.route === 'string') routes.set(row, parsed.route);
    return row;
  });
  await withTripZones(query, ids, routes);
  return rows;
}

async function media(query: Query, { ids, start, end, zone }: Scope): Promise<Raw[]> {
  const rows = await query(
    `select vehicle_id as "unitId", kind as type, source, status, ${ms('started_at')} as at,
        duration_ms as "durationMs", size_bytes as "dataBytes"
      from media where vehicle_id in (${marks(ids)}) and ${within('started_at', ids)}
      order by started_at`,
    [...ids, start, end],
  );
  return rows.map(({ durationMs, ...one }) => ({
    ...one,
    day: dayIn(Number(one.at), zone),
    clips: 1,
    durationSec: Number(durationMs ?? 0) / SECOND_MS,
    dataBytes: Number(one.dataBytes ?? 0),
  }));
}

function cached<K, V>(make: (key: K) => V): (key: K) => V {
  const seen = new Map<K, V>();
  return (key) => {
    if (!seen.has(key)) seen.set(key, make(key));
    return seen.get(key) as V;
  };
}

/**
 * One row per unit with a camera per day of the window, even a silent day: health is read off
 * quiet hours, and an entirely quiet day is the one that matters most.
 */
async function health(query: Query, { units, ids, start, end, zone }: Scope): Promise<Raw[]> {
  const [seen, clips, alarms] = await Promise.all([
    query(
      `select v.id as "unitId", ${ms('t.at')} as at
        from telemetry t join vehicle v on v.ident = t.ident
        where v.id in (${marks(ids)}) and t.valid and ${within('t.at', ids)}
        group by v.id, at`,
      [...ids, start, end],
    ),
    query(
      `select vehicle_id as "unitId", ${ms('started_at')} as at, coalesce(size_bytes, 0)::float8 as "dataBytes"
        from media where vehicle_id in (${marks(ids)}) and ${within('started_at', ids)}`,
      [...ids, start, end],
    ),
    query(
      `select vehicle_id as "unitId", ${ms('occurred_at')} as at
        from event where vehicle_id in (${marks(ids)}) and ${within('occurred_at', ids)}`,
      [...ids, start, end],
    ),
  ]);

  const dayOfInstant = cached((at: number) => dayIn(at, zone));
  const spanOf = cached((day: string) => daySpan(day, zone));

  /// An hour is counted from the day's first instant rather than read off the clock, so the hour a
  /// clock goes back through counts twice, as it was lived.
  const hours = new Map<string, Set<number>>();
  for (const row of seen) {
    const at = Number(row.at);
    const day = dayOfInstant(at);
    const key = `${row.unitId}|${day}`;
    const set = hours.get(key) ?? new Set<number>();
    set.add(Math.floor((at - spanOf(day).start) / HOUR_MS));
    hours.set(key, set);
  }
  const keyOf = (row: Raw) => `${row.unitId}|${dayOfInstant(Number(row.at))}`;
  const instantOf = (row: Raw) => `${row.unitId}|${dayIn(Number(row.at), zone)}`;
  const eventEvidence = grouped(alarms, instantOf, (one) => ({ at: Number(one.at), value: 1 }));
  const clipEvidence = grouped(clips, instantOf, (one) => ({ at: Number(one.at), value: 1 }));
  const byteEvidence = grouped(clips, instantOf, (one) => ({
    at: Number(one.at),
    value: Number(one.dataBytes),
  }));
  const onlineEvidence = grouped(seen, keyOf, (one) => {
    const at = Number(one.at);
    const day = dayOfInstant(at);
    return {
      at,
      value: 1,
      key: Math.floor((at - spanOf(day).start) / HOUR_MS),
    };
  });

  const rows: Raw[] = [];
  for (let day = dayIn(start, zone); spanOf(day).start < end; day = shiftDay(day, 1)) {
    const span = spanOf(day);
    for (const unit of units) {
      const key = `${unit.id}|${day}`;
      rows.push({
        unitId: unit.id,
        day,
        begin: span.start,
        end: span.end,
        onlineHours: hours.get(key)?.size ?? 0,
        windowHours: (span.end - span.start) / HOUR_MS,
        clips: clipEvidence.get(key)?.length ?? 0,
        events: eventEvidence.get(key)?.length ?? 0,
        dataBytes: (byteEvidence.get(key) ?? []).reduce((total, one) => total + one.value, 0),
        eventEvidence: eventEvidence.get(key) ?? [],
        clipEvidence: clipEvidence.get(key) ?? [],
        byteEvidence: byteEvidence.get(key) ?? [],
        onlineEvidence: onlineEvidence.get(key) ?? [],
      });
    }
  }
  return rows;
}

export function fleetLoaders(
  query: Query,
  addresses: Addresses,
  /// The H3 resolution the events' places are cut at.
  resolution: number,
): Record<FleetSource, Loader<unknown>> {
  return {
    trips: (scope) => trips(query, scope),
    events: (scope) => eventRows(query, addresses, resolution, scope),
    media: (scope) => media(query, scope),
    units: async (scope) => unitRows(scope),
    health: (scope) => health(query, scope),
    zoneVisits: (scope) => zoneVisitRows(query, scope),
    stops: (scope) => stopRows(query, addresses, scope),
  };
}

/// A camera's health is asked of units with a camera, the ones that answer with a camera status.
export const fleetCovers: Partial<Record<FleetSource, (unit: Unit) => boolean>> = {
  health: (unit) => unit.attrs.cameraStatus !== undefined,
};

/// Every vehicle the ids name, or all of them, as the units a report is about, each with the names
/// of the groups it is in, and the camera status every unit answers with, from the contract's rule,
/// so a report keeps no list of faults of its own.
export function fleetUnits(query: Query): { list: (ids: string[]) => Promise<Unit[]> } {
  return {
    list: async (ids) => {
      const only = ids.length > 0 ? `where id in (${marks(ids)})` : '';
      const [rows, groups] = await Promise.all([
        query(
          `select id, name, plate, model, camera_channels, camera_sd, camera_obstructed, camera_online, speed_kmh,
              coalesce(mileage_km, odometer_km) as odometer_km, ${ms('last_seen_at')} as last_seen_at, camera_lost_channels,
              ${ms('camera_last_active_at')} as last_active_at, ${ms('camera_sd_since')} as sd_since,
              ${ms('camera_obstructed_since')} as obstructed_since, camera_lost_since,
              sensor_sd, ${ms('sensor_sd_since')} as sensor_sd_since, sensor_covered
            from vehicle ${only}
            order by name`,
          ids,
        ),
        query(
          `select m.unit_id as id, g.name from unit_group_member m
            join unit_group g on g.id = m.group_id
            ${only.replace('id in', 'm.unit_id in')}
            order by g.name`,
          ids,
        ),
      ]);
      const groupsOf = grouped(
        groups,
        (one) => String(one.id),
        (one) => String(one.name),
      );
      const stamp = (at: unknown) => (at == null ? null : Number(at));
      return rows.map((row) => {
        const facts = {
          connected: row.camera_online === true,
          lastActiveAt: stamp(row.last_active_at),
          lastSeenAt: stamp(row.last_seen_at),
          cameraSd: String(row.camera_sd),
          cameraObstructed: row.camera_obstructed === true,
          cameraLostChannels: (row.camera_lost_channels as number[] | null) ?? [],
          cameraSdSince: stamp(row.sd_since),
          cameraObstructedSince: stamp(row.obstructed_since),
          cameraLostSince: (row.camera_lost_since as Record<string, string> | null) ?? {},
          sensorSd: row.sensor_sd == null ? null : String(row.sensor_sd),
          sensorSdSince: stamp(row.sensor_sd_since),
          sensorCovered: (row.sensor_covered as Record<string, string> | null) ?? null,
        };
        const camera = cameraHealthOf(facts);
        const sensed = sensedCamera(facts);
        return {
          id: String(row.id),
          name: String(row.name),
          attrs: {
            plate: row.plate,
            type: row.model,
            /// Left blank for a unit without a camera.
            ...(row.camera_channels == null
              ? {}
              : {
                  sd: sensed.cameraSd,
                  obstructed: sensed.cameraObstructed ? 'yes' : 'no',
                  online: row.camera_online ? 'yes' : 'no',
                  cameraStatus: camera.status,
                  cameraReason: camera.reasons[0]?.code ?? '',
                }),
            speedKmh: row.speed_kmh,
            odometerKm: row.odometer_km,
            ...(row.last_seen_at == null ? {} : { lastSeen: Number(row.last_seen_at) }),
            unitGroup: groupsOf.get(String(row.id)) ?? [],
          },
        };
      });
    },
  };
}
