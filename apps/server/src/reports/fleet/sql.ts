// The fleet's sources over this install's Postgres tables, written as plain SQL through an executor
// the install hands in, so nothing here opens a database or knows which driver runs it.
import { cameraHealthOf, HOUR_MS, SECOND_MS, sensedCamera } from '@routly/contract';
import { dayIn, daySpan, shiftDay } from '../day.js';
import { type Loader, type Raw, type Scope, type Unit, unitRows } from '../engine/index.js';
import type { FleetSource } from './catalog.js';
import { at, ms } from './epoch.js';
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

/// Both kinds of interval, never raw telemetry: one row per trip and one per idle, each trip
/// carrying the idle and the events that fall inside it. An interval is read when it overlaps the
/// window, and one that sticks out of it counts for the share of its time inside, as today's
/// distance does on a unit. It stays one row, filed on the day its inside part begins.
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
    row.events = lowerBound(times, to) - lowerBound(times, from);
    const parsed = typeof span.metrics === 'string' ? JSON.parse(span.metrics) : span.metrics;
    if (typeof parsed?.route === 'string') routes.set(row, parsed.route);
    return row;
  });
  await withTripZones(query, ids, routes);
  return rows;
}

/// Severity is an alert's to give. A record no alert graded has none, rather than the 0 of its
/// column, which a `low` alert sets too: footage, a recording and a card a person made are such.
async function events(query: Query, { ids, start, end, zone }: Scope): Promise<Raw[]> {
  const rows = await query(
    `select vehicle_id as "unitId", type, review_status as status, on_board as "onBoard",
        ${ms('occurred_at')} as at, speed_kmh as "speedKmh",
        case when detail @> '{"byAlert": true}' then severity end as severity
      from event where vehicle_id in (${marks(ids)}) and ${within('occurred_at', ids)}
      order by occurred_at`,
    [...ids, start, end],
  );
  return rows.map((one) => ({
    ...one,
    day: dayIn(Number(one.at), zone),
    onBoard: one.onBoard ? 'yes' : 'no',
    events: 1,
  }));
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

/// Rows are counted per quarter hour and filed under a day here, in the install's zone rather than
/// the session's. A quarter is the coarsest bucket every zone's midnight falls on: some are offset
/// by 30 or 45 minutes.
const QUARTER_MS = 900_000;
const QUARTER = (column: string) => `floor(${ms(column)} / ${QUARTER_MS})::float8`;

function cached<K, V>(make: (key: K) => V): (key: K) => V {
  const seen = new Map<K, V>();
  return (key) => {
    if (!seen.has(key)) seen.set(key, make(key));
    return seen.get(key) as V;
  };
}

/**
 * One row per unit per day of the window, whether or not that day said anything: a camera's health
 * is read off the hours it was quiet, and a day with no telemetry is the day that matters most.
 */
async function health(query: Query, { units, ids, start, end, zone }: Scope): Promise<Raw[]> {
  const [seen, clips, alarms] = await Promise.all([
    query(
      `select v.id as "unitId", ${QUARTER('t.at')} as q
        from telemetry t join vehicle v on v.ident = t.ident
        where v.id in (${marks(ids)}) and t.valid and ${within('t.at', ids)}
        group by v.id, q`,
      [...ids, start, end],
    ),
    query(
      `select vehicle_id as "unitId", ${QUARTER('started_at')} as q,
          count(*)::int as clips, coalesce(sum(size_bytes), 0)::float8 as bytes
        from media where vehicle_id in (${marks(ids)}) and ${within('started_at', ids)}
        group by vehicle_id, q`,
      [...ids, start, end],
    ),
    query(
      `select vehicle_id as "unitId", ${QUARTER('occurred_at')} as q, count(*)::int as events
        from event where vehicle_id in (${marks(ids)}) and ${within('occurred_at', ids)}
        group by vehicle_id, q`,
      [...ids, start, end],
    ),
  ]);

  const dayOfQuarter = cached((q: number) => dayIn(q * QUARTER_MS, zone));
  const spanOf = cached((day: string) => daySpan(day, zone));

  /// An hour is counted from the day's first instant rather than read off the clock, so the hour a
  /// clock goes back through counts twice, as it was lived.
  const hours = new Map<string, Set<number>>();
  for (const row of seen) {
    const q = Number(row.q);
    const day = dayOfQuarter(q);
    const key = `${row.unitId}|${day}`;
    const set = hours.get(key) ?? new Set<number>();
    set.add(Math.floor((q * QUARTER_MS - spanOf(day).start) / HOUR_MS));
    hours.set(key, set);
  }
  const summed = (rows: Raw[], column: string) => {
    const by = new Map<string, number>();
    for (const row of rows) {
      const key = `${row.unitId}|${dayOfQuarter(Number(row.q))}`;
      by.set(key, (by.get(key) ?? 0) + Number(row[column]));
    }
    return by;
  };
  const clipCount = summed(clips, 'clips');
  const bytes = summed(clips, 'bytes');
  const eventCount = summed(alarms, 'events');

  const rows: Raw[] = [];
  for (let day = dayIn(start, zone); spanOf(day).start < end; day = shiftDay(day, 1)) {
    const span = spanOf(day);
    for (const unit of units) {
      const key = `${unit.id}|${day}`;
      rows.push({
        unitId: unit.id,
        day,
        onlineHours: hours.get(key)?.size ?? 0,
        windowHours: (span.end - span.start) / HOUR_MS,
        clips: clipCount.get(key) ?? 0,
        events: eventCount.get(key) ?? 0,
        dataBytes: bytes.get(key) ?? 0,
      });
    }
  }
  return rows;
}

export function fleetLoaders(
  query: Query,
  addresses: Addresses,
): Record<FleetSource, Loader<unknown>> {
  return {
    trips: (scope) => trips(query, scope),
    events: (scope) => events(query, scope),
    media: (scope) => media(query, scope),
    units: async (scope) => unitRows(scope),
    health: (scope) => health(query, scope),
    zoneVisits: (scope) => zoneVisitRows(query, scope),
    stops: (scope) => stopRows(query, addresses, scope),
  };
}

/// Every vehicle the ids name, or all of them, as the units a report is about, each with the names
/// of the groups it is in, and the camera status every unit answers with, from the contract's rule,
/// so a report keeps no list of faults of its own.
export function fleetUnits(query: Query): { list: (ids: string[]) => Promise<Unit[]> } {
  return {
    list: async (ids) => {
      const only = ids.length > 0 ? `where id in (${marks(ids)})` : '';
      const [rows, groups] = await Promise.all([
        query(
          `select id, name, plate, model, camera_sd, camera_obstructed, camera_online, speed_kmh,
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
            sd: sensed.cameraSd,
            obstructed: sensed.cameraObstructed ? 'yes' : 'no',
            online: row.camera_online ? 'yes' : 'no',
            speedKmh: row.speed_kmh,
            odometerKm: row.odometer_km,
            ...(row.last_seen_at == null ? {} : { lastSeen: Number(row.last_seen_at) }),
            cameraStatus: camera.status,
            cameraReason: camera.reasons[0]?.code ?? '',
            unitGroup: groupsOf.get(String(row.id)) ?? [],
          },
        };
      });
    },
  };
}
