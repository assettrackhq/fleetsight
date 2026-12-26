// What the fleet's reports know about zones: the visits the engine closed, and the zone a trip set
// out from and arrived in. Points are tested as the units inside a zone now are, so a report and the
// zone list never disagree about where a zone's edge is.

import { dayIn } from '@routly/contract';
import { isPointInGeofence } from 'fleet-telematics-engine';
import type { Raw, Scope } from '../engine/index.js';
import { ENGINE_TYPE, type Geometry, testedGeometry } from '../geofence.js';
import { at, ms } from './epoch.js';

type Query = (sql: string, params: unknown[]) => Promise<Raw[]>;
/// A point as the engine tests it.
export type Spot = { lat: number; lon: number };

const marks = (ids: string[]) => ids.map((_, at) => `$${at + 1}`).join(', ');

/// One row per visit the engine closed that overlaps the window; one still open has no row yet. A
/// visit that sticks out of the window dwells for its time inside, as a stop does.
export async function zoneVisitRows(query: Query, { ids, start, end, zone }: Scope) {
  const rows = await query(
    `select i.vehicle_id as "unitId", z.name as zone, ${ms('i."begin"')} as entered,
        ${ms('i."end"')} as "left"
      from "interval" i join zone z on z.id = i.partition_key
      where i.vehicle_id in (${marks(ids)}) and i.type = 'geofence-visit'
        and i."begin" < ${at(ids.length + 2)}
        and i."end" > ${at(ids.length + 1)}
      order by i."begin"`,
    [...ids, start, end],
  );
  return rows.map((row): Raw => {
    const entered = Number(row.entered);
    const left = Number(row.left);
    const from = Math.max(entered, start);
    const to = Math.min(left, end);
    return {
      unitId: String(row.unitId),
      day: dayIn(from, zone),
      zone: row.zone,
      entered,
      left,
      begin: from,
      end: to,
      dwellMin: Math.max(0, to - from),
      visits: 1,
    };
  });
}

/// The first and the last point of an encoded polyline, as the engine's route counter writes it.
function routeEnds(encoded: string): Spot[] {
  const points: Spot[] = [];
  let at = 0;
  let lat = 0;
  let lon = 0;
  const next = () => {
    let shift = 0;
    let value = 0;
    let byte: number;
    do {
      byte = encoded.charCodeAt(at) - 63;
      at += 1;
      value |= (byte & 31) << shift;
      shift += 5;
    } while (byte >= 32 && at < encoded.length);
    return value & 1 ? ~(value >> 1) : value >> 1;
  };
  while (at < encoded.length) {
    lat += next();
    lon += next();
    points.push({ lat: lat / 1e5, lon: lon / 1e5 });
  }
  return points.length === 0 ? [] : [points[0]!, points.at(-1)!];
}

/**
 * Names the zone a unit stood in at a spot: of the zones that cover the unit, the first by name
 * that holds the spot; undefined outside every zone. One read of the zones and the units' groups.
 */
export async function zoneNamer(
  query: Query,
  ids: string[],
): Promise<(unitId: string, spot: Spot) => string | undefined> {
  const zones = await query(
    `select name, kind, geometry, center_lat, center_lon, radius_m, groups from zone order by name`,
    [],
  );
  if (zones.length === 0) return () => undefined;
  const members = await query(
    `select unit_id as "unitId", group_id as "groupId" from unit_group_member
      where unit_id in (${marks(ids)})`,
    ids,
  );
  const groupsOf = new Map<string, Set<string>>();
  for (const one of members) {
    const set = groupsOf.get(String(one.unitId)) ?? new Set<string>();
    set.add(String(one.groupId));
    groupsOf.set(String(one.unitId), set);
  }
  const shapes = zones.map((one) => {
    const json = (value: unknown) => (typeof value === 'string' ? JSON.parse(value) : value);
    return {
      name: String(one.name),
      groups: (json(one.groups) as string[] | null) ?? [],
      shape: {
        type: ENGINE_TYPE[one.kind as keyof typeof ENGINE_TYPE] ?? '',
        geometry: testedGeometry(json(one.geometry) as Geometry),
        centerLat: one.center_lat as number | null,
        centerLon: one.center_lon as number | null,
        radius: one.radius_m as number | null,
      },
    };
  });
  return (unitId, { lat, lon }) => {
    const mine = groupsOf.get(unitId);
    return shapes.find(
      (one) =>
        (one.groups.length === 0 || one.groups.some((id) => mine?.has(id))) &&
        isPointInGeofence(lat, lon, one.shape),
    )?.name;
  };
}

/**
 * Names on each trip the zone it began in and the one it ended in, by `zoneNamer` at the route's
 * first and last point. A trip outside every zone, and an idle, which has no route, carry neither.
 */
export async function withTripZones(
  query: Query,
  ids: string[],
  routes: Map<Raw, string>,
): Promise<void> {
  if (routes.size === 0) return;
  const named = await zoneNamer(query, ids);
  for (const [row, route] of routes) {
    const [first, last] = routeEnds(route);
    if (!first || !last) continue;
    const startZone = named(String(row.unitId), first);
    const endZone = named(String(row.unitId), last);
    if (startZone) row.startZone = startZone;
    if (endZone) row.endZone = endZone;
  }
}
