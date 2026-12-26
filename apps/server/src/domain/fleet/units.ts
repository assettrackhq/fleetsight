// The vehicle list with the live status and monitoring totals the console's Unit asks for,
// lifted out of the route so the board and the agent layer read the same figures.
import {
  type CameraHealth,
  cameraHealthOf,
  dayIn,
  daySpan,
  METRES_PER_KM,
  UNIT_STATUS,
  type UnitStatus,
  type Unit as UnitWire,
} from '@routly/contract';
import { and, asc, eq, gte, inArray, type SQL, sql } from 'drizzle-orm';
import {
  countedKm,
  ignitionSensor,
  stillMs,
  TRIP_DEFAULTS,
  TRIP_TYPE,
  type TripSettings,
  tripAnswer,
  tripSettingsOf,
} from '../../adapters/engine/index.js';
import { limits } from '../../config/limits.js';
import { HOUR_MS } from '../../config/time.js';
import { columns, db, rowsOf } from '../../db/client.js';
import { epochMs } from '../../db/epoch.js';
import {
  calcState,
  dataUsage,
  event,
  interval,
  telemetry,
  type Vehicle,
  vehicle,
} from '../../db/schema.js';
import { addressesAt } from '../core/index.js';
import { zonesNow } from '../zones/index.js';
import { channelsOf } from './channels.js';
import { vehicleAnswer } from './vehicles.js';

export { UNIT_STATUS, type UnitStatus };

/// One unit as the board draws it: the vehicle row plus what this list has to count.
export type Unit = Vehicle & {
  status: UnitStatus;
  stateMs: number;
  address: string | null;
  distanceTodayKm: number;
  engineHours: number;
  dataMonthBytes: number;
  dataTotalBytes: number;
  openEvents: number;
  fix: boolean;
  satellites: number;
  cameraHealth: CameraHealth;
  zones: UnitWire['zones'];
  ignitionSensor: boolean;
};

/// A unit as the contract answers it: `vehicleAnswer`, with the satellites of its last message.
export function unitAnswer({ satellites, ignitionSensor, ...unit }: Unit) {
  const row = vehicleAnswer(unit);
  return {
    ...row,
    position: { ...row.position, satellites },
    trip: tripAnswer(unit, ignitionSensor),
  };
}

function statusOf(
  unit: Vehicle,
  now: number,
  moved: number | undefined,
  trip: TripSettings,
): UnitStatus {
  const seen = unit.lastSeenAt?.getTime();
  // An open camera line is the unit reachable, however long a parked one goes without a position.
  if (!unit.connected && (seen === undefined || now - seen > limits.units.offlineAfter))
    return 'offline';
  if (unit.acc && unit.speedKmh > trip.movingKmh) return 'moving';
  // Standing still is a stop inside the trip until the trip calculator would close it, whether the
  // engine runs or not; past that the trip has ended and the unit is parked.
  return moved !== undefined && now - moved <= stillMs(trip) ? 'idle' : 'stopped';
}

/// The engine's state for the trip a unit is on, read for how far it has gone so far.
const OPEN_TRIP = `interval:${TRIP_TYPE}`;
type OpenTrip = {
  openedAt?: string;
  lastActiveAt?: string;
  counters?: { distanceMetres?: number; values?: Record<string, unknown> };
};

function mapBy<T, K, V>(rows: T[], key: (row: T) => K, value: (row: T) => V): Map<K, V> {
  const map = new Map<K, V>();
  for (const row of rows) map.set(key(row), value(row));
  return map;
}

/// One row of a unit's history: the newest (or, `asc`, the oldest) message that matches. Each is a
/// walk down the (ident, at) primary key that stops at its first hit, so the list costs the same for
/// a fleet with a week behind it as for one with years; a max() grouped by ident read every message
/// the install ever kept.
/// The outer ident is spelled with its table: drizzle leaves a column bare in a one-table select,
/// and a bare "ident" inside the subquery would name telemetry's own. The moving speed is each
/// unit's own, read off the outer row the same way.
function historyEdges() {
  const outerIdent = sql`${vehicle}.${sql.identifier(vehicle.ident.name)}`;
  const outerTrip = sql`${vehicle}.${sql.identifier(vehicle.trip.name)}`;
  const movingKmh = sql`coalesce((${outerTrip} ->> 'movingKmh')::float8, ${TRIP_DEFAULTS.movingKmh})`;
  const edge = <T>(column: SQL, where: SQL, order: 'asc' | 'desc' = 'desc') =>
    sql<T | null>`(select ${column} from ${telemetry} where ${telemetry.ident} = ${outerIdent} and ${where} order by ${telemetry.at} ${sql.raw(order)} limit 1)`;
  /// `valid and acc` is spelled out ahead of the speed so the query matches `telemetry_driving`, a
  /// partial index that leaves out the messages of an engine that is off: a unit parked for weeks
  /// walks its ignition-on messages back to its last trip, not every heartbeat it sent since.
  const moving = sql`${telemetry.acc} and ${telemetry.speedKmh} > ${movingKmh}`;
  // Epoch ms, not a Date: the column's mapping does not reach into a subquery.
  const ms = sql`(${epochMs(telemetry.at)})::float8`;
  return {
    /// The last message that was moving.
    moved: edge<number>(ms, sql`${telemetry.valid} and ${moving}`),
    /// The last message that was not moving: a moving unit has been on the move since then.
    still: edge<number>(ms, sql`${telemetry.valid} and not (${moving})`),
    oldest: edge<number>(ms, sql`${telemetry.valid}`, 'asc'),
    fix: edge<boolean>(sql`coalesce(${telemetry.fix}, ${telemetry.valid})`, sql`true`),
    satellites: edge<number>(sql`${telemetry.satellites}`, sql`true`),
  };
}

/// The units and their statuses and nothing else: what a search by place needs before it measures
/// a distance, without the trips, the usage and the addresses `listUnits` reads for the board.
export async function listStatuses(): Promise<{ unit: Vehicle; status: UnitStatus }[]> {
  const now = Date.now();
  const { moved } = historyEdges();
  return (
    await db
      .select({ unit: columns(vehicle), moved })
      .from(vehicle)
      .orderBy(asc(vehicle.name), asc(vehicle.id))
  ).map(({ unit, moved }) => ({
    unit,
    status: statusOf(unit, now, moved ?? undefined, tripSettingsOf(unit)),
  }));
}

/// Every unit with the figures the board and the agent both ask for, or, given ids, just those
/// units: one unit's page then reads only its own rows, not the whole fleet's tables. `zone` is
/// where today begins, for the distance today. `now` is the moment the statuses and today are
/// measured at, which a caller replaying a past time can name instead of the wall clock.
export async function listUnits(zone: string, ids?: string[], now = Date.now()): Promise<Unit[]> {
  /// An empty inArray is not the same question as 'every unit': no ids asked for means no units.
  if (ids?.length === 0) return [];
  const found = await db
    .select({ row: columns(vehicle), history: historyEdges(), ignition: ignitionSensor() })
    .from(vehicle)
    .where(ids === undefined ? undefined : inArray(vehicle.id, ids))
    .orderBy(asc(vehicle.name), asc(vehicle.id));
  const rows = found.map((one) => one.row);
  const idents = rows.map((row) => row.ident);

  /// The scopes stay undefined when the whole fleet is asked for, and drizzle drops undefined
  /// conditions, so every query below then issues exactly the SQL it always did.
  const intervalScope = ids === undefined ? undefined : inArray(interval.vehicleId, ids);
  const eventScope = ids === undefined ? undefined : inArray(event.vehicleId, ids);
  const usageScope = ids === undefined ? undefined : inArray(dataUsage.ident, idents);
  const stateScope = ids === undefined ? undefined : inArray(calcState.deviceKey, ids);

  const todayStart = new Date(daySpan(dayIn(now, zone), zone).start);
  /// A trip counts toward today by the share of its time that fell today, so a night drive is
  /// split at midnight rather than landing whole on the day it began; the trip still open adds
  /// what it has covered so far.
  const today = todayStart.getTime();
  const share = (begin: number, end: number) =>
    end > begin ? (end - Math.max(begin, today)) / (end - begin) : 1;
  const distanceToday = new Map<string, number>();
  for (const row of await db
    .select({
      vehicleId: interval.vehicleId,
      km: sql<number>`sum(coalesce((${interval.metrics} ->> 'distance')::float8, 0) * (case when ${interval.end} > ${interval.begin} then extract(epoch from ${interval.end} - greatest(${interval.begin}, ${todayStart})) / extract(epoch from ${interval.end} - ${interval.begin}) else 1 end))::float8`,
    })
    .from(interval)
    .where(and(intervalScope, eq(interval.type, 'trip'), gte(interval.end, todayStart)))
    .groupBy(interval.vehicleId))
    distanceToday.set(row.vehicleId, row.km);
  /// The trip each unit is on now, which no interval row holds until it closes.
  const openTrips = new Map<string, { begin: number; end: number; km: number }>();
  for (const row of await db
    .select({ vehicleId: calcState.deviceKey, state: calcState.state })
    .from(calcState)
    .where(and(stateScope, eq(calcState.name, OPEN_TRIP)))) {
    const open = (row.state as Record<string, OpenTrip>)[''];
    if (!open?.openedAt) continue;
    openTrips.set(row.vehicleId, {
      begin: Date.parse(open.openedAt),
      end: Date.parse(open.lastActiveAt ?? open.openedAt),
      /// Measured as the trip will be once it closes, so today's km does not jump then.
      km: countedKm(
        open.counters?.values?.odometerStart,
        open.counters?.values?.odometerEnd,
        (open.counters?.distanceMetres ?? 0) / METRES_PER_KM,
      ),
    });
  }
  for (const [vehicleId, open] of openTrips) {
    if (open.km === 0 || open.end < today) continue;
    const km = open.km * share(open.begin, open.end);
    distanceToday.set(vehicleId, (distanceToday.get(vehicleId) ?? 0) + km);
  }
  for (const [id, km] of distanceToday) distanceToday.set(id, Math.round(km * 10) / 10);

  /// Engine hours: the time the ignition was on, which is every trip and every idle the engine
  /// compiled, and the trip still open. An idle at a light lies inside its trip and is counted once, so the hours are the
  /// union of the two. Counted from the first position this install kept, not the engine's own meter.
  /// One sweep over each unit's interval edges, in time order: the trips and idles open at a moment
  /// are counted by running sums, and a stretch lasts for its trips plus its idles less their product
  /// (an idle with no trip round it counts, an idle inside a trip counts once). A subquery per idle
  /// over the trips round it read every trip the unit ever made for each of them.
  /// note: linear in the intervals kept (about 0.8 s for 150k), a total per unit kept by the compiler is the way past that.
  const bounds = (at: SQL, sign: '' | '-') =>
    sql`select ${interval.vehicleId} as vehicle_id, ${at} as at, ${sql.raw(sign)}(${interval.type} = 'trip')::int as trips, ${sql.raw(sign)}(${interval.type} = 'idle')::int as idles from ${interval} where ${and(intervalScope, inArray(interval.type, ['trip', 'idle']))}`;
  const engineHours = mapBy(
    await rowsOf<{ vehicle_id: string; ms: number }>(sql`
      with bounds as (${bounds(sql`${interval.begin}`, '')} union all ${bounds(sql`${interval.end}`, '-')}),
      swept as (
        select vehicle_id, at, lead(at) over each as next,
          sum(trips) over each as trips, sum(idles) over each as idles
        from bounds window each as (partition by vehicle_id order by at)
      )
      select vehicle_id, coalesce(sum(${epochMs(sql`next - at`)} * (trips + idles - trips * idles)), 0)::float8 as ms
      from swept where next is not null group by vehicle_id`),
    (row) => row.vehicle_id,
    (row) => row.ms,
  );
  /// The open trip, less the idles already written inside it, which the sum above counted.
  const idlesInOpen =
    openTrips.size === 0
      ? []
      : await db
          .select({ vehicleId: interval.vehicleId, begin: interval.begin, end: interval.end })
          .from(interval)
          .where(
            and(
              inArray(interval.vehicleId, [...openTrips.keys()]),
              eq(interval.type, 'idle'),
              gte(interval.end, new Date(Math.min(...[...openTrips.values()].map((o) => o.begin)))),
            ),
          );
  for (const [vehicleId, open] of openTrips) {
    const idled = idlesInOpen
      .filter((idle) => idle.vehicleId === vehicleId)
      .reduce(
        (sum, idle) =>
          sum +
          Math.max(
            0,
            Math.min(open.end, idle.end.getTime()) - Math.max(open.begin, idle.begin.getTime()),
          ),
        0,
      );
    engineHours.set(vehicleId, (engineHours.get(vehicleId) ?? 0) + open.end - open.begin - idled);
  }
  for (const [id, ms] of engineHours) engineHours.set(id, Math.round((ms / HOUR_MS) * 10) / 10);

  /// The unit's tasks still to do, as the Tasks page counts them. Spelled as `event_open_vehicle`
  /// spells it, so the count is read off that partial index.
  const openEvents = mapBy(
    await db
      .select({ vehicleId: event.vehicleId, total: sql<number>`count(*)::int` })
      .from(event)
      .where(and(eventScope, sql`${event.onBoard} and ${event.reviewStatus} <> 'done'`))
      .groupBy(event.vehicleId),
    (row) => row.vehicleId,
    (row) => row.total,
  );

  /// A day is stored as 'YYYY-MM-DD', so this month is the rows whose first seven characters are
  /// this month: one comparison, and a day a skewed clock dated into a later month stays out of it.
  const thisMonth = new Date(now).toISOString().slice(0, 7);
  const bytes = mapBy(
    await db
      .select({
        ident: dataUsage.ident,
        month: sql<number>`coalesce(sum(case when substr(${dataUsage.day}, 1, 7) = ${thisMonth} then ${dataUsage.bytes} else 0 end), 0)::float8`,
        total: sql<number>`coalesce(sum(${dataUsage.bytes}), 0)::float8`,
      })
      .from(dataUsage)
      .where(usageScope)
      .groupBy(dataUsage.ident),
    (row) => row.ident,
    (row) => row,
  );

  const addresses = await addressesAt(rows);
  const zones = await zonesNow(rows, new Date(now));
  return found.map(({ row, history, ignition }, i) => {
    const moved = history.moved ?? undefined;
    const status = statusOf(row, now, moved, tripSettingsOf(row));
    const seen = row.lastSeenAt?.getTime();
    const oldest = history.oldest ?? undefined;

    let stateMs = 0;
    if (status === 'offline') {
      stateMs = seen === undefined ? 0 : now - seen;
    } else if (status !== 'moving') {
      const since = moved ?? oldest;
      stateMs = since === undefined ? 0 : now - since;
    } else {
      const since = history.still ?? oldest;
      stateMs = since === undefined ? 0 : now - since;
    }

    return {
      ...row,
      channels: channelsOf(row),
      status,
      // A receiver may stamp a fix up to `fixAhead` past this clock, which would read as a state
      // entered in the future.
      stateMs: Math.max(0, stateMs),
      address: addresses[i] ?? null,
      distanceTodayKm: distanceToday.get(row.id) ?? 0,
      engineHours: engineHours.get(row.id) ?? 0,
      dataMonthBytes: bytes.get(row.ident)?.month ?? 0,
      dataTotalBytes: bytes.get(row.ident)?.total ?? 0,
      openEvents: openEvents.get(row.id) ?? 0,
      fix: history.fix === true,
      satellites: history.satellites ?? 0,
      cameraHealth: cameraHealthOf(row),
      zones: zones.get(row.id) ?? [],
      ignitionSensor: ignition === true,
    };
  });
}

/**
 * A `units` list param, comma-separated (repeats arrive joined): trimmed and deduped, never cut. On
 * a GET the HTTP server already refuses a request line past its header limit, with a 431.
 */
export const unitsOf = (raw: string | undefined): string[] =>
  [...new Set((raw ?? '').split(',').map((one) => one.trim()))].filter((one) => one !== '');
