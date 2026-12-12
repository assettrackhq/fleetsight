// What a unit's sensors read now, and how each moved over a window, both off the telemetry rows.
// Every reading here is a column the tracker already sends; there is no sensor calibration yet.
import { and, asc, desc, eq, getTableColumns, gte, inArray, lte, type SQL, sql } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { columns, db } from '../../db/client.js';
import type { Row as TableRow } from '../../db/schema/shared.js';
import { telemetry, vehicle } from '../../db/schema.js';
import { addressAt, NAMED } from '../core/index.js';
import { paramsAlong } from './paramsRead.js';

type Row = TableRow<typeof telemetry>;

/** The sensors a telemetry row carries, in the order the console lists them. */
export const SENSORS: {
  key: string;
  label: string;
  unit: string;
  read: (row: Row) => number;
  show: (n: number) => string;
}[] = [
  {
    key: 'speed',
    label: 'Speed',
    unit: 'km/h',
    read: (r) => r.speedKmh,
    show: (n) => `${Math.round(n)} km/h`,
  },
  {
    key: 'ignition',
    label: 'Ignition',
    unit: '',
    read: (r) => (r.acc ? 1 : 0),
    show: (n) => (n ? 'On' : 'Off'),
  },
  { key: 'satellites', label: 'Satellites', unit: '', read: (r) => r.satellites, show: String },
  { key: 'signal', label: 'Signal', unit: '', read: (r) => r.rssi, show: String },
  {
    key: 'altitude',
    label: 'Altitude',
    unit: 'm',
    read: (r) => r.altitudeM,
    show: (n) => `${Math.round(n)} m`,
  },
  {
    key: 'heading',
    label: 'Heading',
    unit: '°',
    read: (r) => r.headingDeg,
    show: (n) => `${Math.round(n)}°`,
  },
  {
    key: 'odometer',
    label: 'Odometer',
    unit: 'km',
    read: (r) => r.odometerKm,
    show: (n) => `${Math.round(n)} km`,
  },
];

/** A chart is a few hundred pixels wide; more points than this only cost the wire. */

/** Telemetry is keyed by ident, not vehicle id, so every read here starts from the vehicle row. */
export async function identOf(id: string): Promise<string | null> {
  return (
    (await db.select({ ident: vehicle.ident }).from(vehicle).where(eq(vehicle.id, id)))[0]?.ident ??
    null
  );
}

/** `null` when the unit does not exist; no valid fix yet is an empty list. */
export async function latestReadings(id: string) {
  const ident = await identOf(id);
  return ident ? await readingsOf(ident) : null;
}

/**
 * The latest readings of many units, in the fleet's order (by name); an id that is no unit is left
 * out. No ids means every unit, up to the cap.
 */
export async function fleetReadings(ids: string[] | undefined) {
  const units = db
    .select({ id: vehicle.id, ident: vehicle.ident, name: vehicle.name })
    .from(vehicle)
    .where(ids ? inArray(vehicle.id, ids) : undefined)
    .orderBy(asc(vehicle.name), asc(vehicle.id))
    .limit(limits.sensors.units)
    .as('units');
  const newest = db
    .select(columns(telemetry))
    .from(telemetry)
    .where(and(eq(telemetry.ident, units.ident), eq(telemetry.valid, true)))
    .orderBy(desc(telemetry.at))
    .limit(1)
    .as('newest');
  return (
    await db
      .select({ unitId: units.id, last: newest._.selectedFields })
      .from(units)
      .leftJoinLateral(newest, sql`true`)
      .orderBy(asc(units.name), asc(units.id))
  ).map((one) => ({
    unitId: one.unitId,
    sensors: readingsFrom(one.last?.at ? one.last : undefined),
  }));
}

async function readingsOf(ident: string) {
  const last = (
    await db
      .select(columns(telemetry))
      .from(telemetry)
      .where(and(eq(telemetry.ident, ident), eq(telemetry.valid, true)))
      .orderBy(desc(telemetry.at))
      .limit(1)
  )[0];
  return readingsFrom(last);
}

function readingsFrom(last: Omit<Row, 'orgId'> | null | undefined) {
  if (!last) return [];
  const at = last.at.toISOString();
  return SENSORS.map((s) => ({ key: s.key, label: s.label, value: s.show(s.read(last)), at }));
}

/**
 * Every nth row of the window by time, keeping the last, so a month of messages still draws its
 * shape. Numbered in SQL, so a month is never read whole into memory.
 */
async function thinned(window: SQL | undefined) {
  const numbered = db
    .select({
      ...getTableColumns(telemetry),
      n: sql<number>`row_number() over (order by ${telemetry.at})`.as('n'),
      found: sql<number>`count(*) over ()`.as('found'),
    })
    .from(telemetry)
    .where(window)
    .as('numbered');
  const { n: _, found: __, ...columns } = numbered._.selectedFields;
  const step = sql`greatest(1, (${numbered.found} + ${limits.sensors.chartPoints} - 1) / ${limits.sensors.chartPoints})`;
  return await db
    .select(columns)
    .from(numbered)
    .where(sql`(${numbered.n} - 1) % ${step} = 0 or ${numbered.n} = ${numbered.found}`)
    .orderBy(asc(numbered.at));
}

/**
 * The window thinned for a chart, or with `every` each message up to `limits.sensors.exportPoints`,
 * the oldest first, and `truncated` saying whether the window held more.
 */
export async function sensorSeries(id: string, from: number, to: number, every = false) {
  const ident = await identOf(id);
  if (!ident) return null;
  const cap = limits.sensors.exportPoints;

  const window = and(
    eq(telemetry.ident, ident),
    eq(telemetry.valid, true),
    gte(telemetry.at, new Date(from)),
    lte(telemetry.at, new Date(to)),
  );
  // One past the cap, to know the window held more.
  const rows = every
    ? await db
        .select(columns(telemetry))
        .from(telemetry)
        .where(window)
        .orderBy(asc(telemetry.at))
        .limit(cap + 1)
    : await thinned(window);
  const kept = every ? rows.slice(0, cap) : rows;
  const params = await paramsAlong(
    ident,
    kept.map((row) => row.at),
  );

  return {
    sensors: SENSORS.map((s) => ({ key: s.key, label: s.label, unit: s.unit })),
    points: kept.map((row, i) => ({
      at: row.at.toISOString(),
      position: { latitude: row.lat, longitude: row.lon },
      values: Object.fromEntries(SENSORS.map((s) => [s.key, s.read(row)])),
      // Everything else the device reports, as in force at this point: what custom sensors read.
      params: params[i] ?? {},
      alarms: row.alarms,
    })),
    ...(every ? { truncated: rows.length > cap } : {}),
  };
}

/**
 * Every message in a window, newest first, as it arrived: messages without a fix included, since
 * a device that reports but cannot see the sky is something to see, not to hide.
 */
export async function messagesBetween(id: string, from: number, to: number) {
  const ident = await identOf(id);
  if (!ident) return null;

  const rows = await db
    .select(columns(telemetry))
    .from(telemetry)
    .where(
      and(
        eq(telemetry.ident, ident),
        gte(telemetry.at, new Date(from)),
        lte(telemetry.at, new Date(to)),
      ),
    )
    .orderBy(desc(telemetry.at))
    .limit(limits.sensors.messages + 1);
  // One message asked by its own time gets its address: a whole day would flood the geocoder.
  const one = from === to;
  const shown = rows.slice(0, limits.sensors.messages);
  const params = (await paramsAlong(ident, shown.map((r) => r.at).reverse())).reverse();
  return {
    more: rows.length > limits.sensors.messages,
    messages: await Promise.all(
      shown.map(async (r, i) => ({
        timestamp: r.at.toISOString(),
        receivedAt: r.receivedAt?.toISOString() ?? null,
        kind: r.kind,
        position: {
          latitude: r.lat,
          longitude: r.lon,
          altitude: r.altitudeM,
          speed: r.speedKmh,
          direction: r.headingDeg,
          satellites: r.satellites,
        },
        alarms: r.alarms,
        /// The four the server keeps columns for are read from them: what each message said,
        /// with the server's own word on whether its fix counts.
        params: {
          ...params[i],
          [NAMED.valid]: r.valid,
          [NAMED.ignition]: r.acc,
          [NAMED.mileage]: r.odometerKm,
          [NAMED.signal]: r.rssi,
        },
        ...(one ? { address: r.valid ? await addressAt(r.lat, r.lon) : null } : {}),
      })),
    ),
  };
}
