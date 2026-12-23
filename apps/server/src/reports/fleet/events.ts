// The fleet's events, each filed under the hexagon it fell in. The map's hotspots are cut and named
// by the same functions, so a report grouped by place and the map say the same thing.

import { dayIn, NO_PLACE, previousDayReturn } from '@routly/contract';
import { cellToLatLng, latLngToCell } from 'h3-js';
import type { Raw, Scope } from '../engine/index.js';
import { at, ms } from './epoch.js';
import type { Addresses } from './stops.js';
import type { Spot } from './zones.js';

type Query = (sql: string, params: unknown[]) => Promise<Raw[]>;

/// A hexagon events fell in: its centre, and the spot in it most of them share, which is where its
/// address is read. The centre is a point of a grid, and a public geocoder refuses lookups over one.
export type Place = { cell: string; centre: Spot; busiest: Spot };

/// The hexagon holding a position; none without a fix, which some cameras send as 0, 0. A position
/// off the globe has none either: h3 wraps it round to a hexagon nobody was in.
export function cellAt(lat: unknown, lon: unknown, resolution: number): string | undefined {
  if (typeof lat !== 'number' || typeof lon !== 'number' || (lat === 0 && lon === 0)) return;
  if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) return;
  return latLngToCell(lat, lon, resolution);
}

/// The hexagons a set of positions falls in, by their index. A position may stand for several events.
export function placesOf(
  spots: { lat: unknown; lon: unknown; events: number }[],
  resolution: number,
): Map<string, Place> {
  const counts = new Map<string, Map<string, { spot: Spot; events: number }>>();
  for (const { lat, lon, events } of spots) {
    const cell = cellAt(lat, lon, resolution);
    if (!cell) continue;
    const spot = { lat: lat as number, lon: lon as number };
    const inside = counts.get(cell) ?? new Map<string, { spot: Spot; events: number }>();
    counts.set(cell, inside);
    const key = `${spot.lat},${spot.lon}`;
    inside.set(key, { spot, events: (inside.get(key)?.events ?? 0) + events });
  }
  return new Map(
    [...counts].map(([cell, inside]) => {
      /// Equal spots are settled by their position, so the order rows arrive in names nothing.
      const [busiest] = [...inside.values()].sort(
        (a, b) => b.events - a.events || a.spot.lat - b.spot.lat || a.spot.lon - b.spot.lon,
      );
      const [lat, lon] = cellToLatLng(cell);
      return [cell, { cell, centre: { lat, lon }, busiest: busiest!.spot }];
    }),
  );
}

/// The centre stays in the name: two hexagons on one street are two places. Four decimals are about
/// eleven metres, finer than the smallest hexagon an install may choose.
export function placeName({ centre }: Place, address: string | null): string {
  const middle = `${centre.lat.toFixed(4)}, ${centre.lon.toFixed(4)}`;
  return address ? `${address} · ${middle}` : middle;
}

/// Severity is an alert's to give. A record no alert graded has none, rather than the 0 of its
/// column, which a `low` alert sets too: footage, a recording and a card a person made are such.
///
/// The rows come in the order of `hotspots` in domain/events: a report ranking places by their count
/// keeps the first seen first among equals, so position settles two events of one moment.
export async function eventRows(
  query: Query,
  addresses: Addresses,
  resolution: number,
  { ids, start, end, zone, onDemand }: Scope,
): Promise<Raw[]> {
  const marks = ids.map((_, i) => `$${i + 1}`).join(', ');
  const gap = previousDayReturn(start, zone);
  const tail = previousDayReturn(end, zone);
  const found = await query(
    `select vehicle_id as "unitId", type, review_status as status, on_board as "onBoard",
        ${ms('occurred_at')} as at, speed_kmh as "speedKmh", lat, lon,
        case when detail @> '{"byAlert": true}' then severity end as severity,
        temperature_c as "temperatureC", precipitation_mm as "precipitationMm",
        ice_risk as "iceRisk"
      from event where vehicle_id in (${marks})
        and occurred_at >= ${at(ids.length + 1)} and occurred_at < ${at(ids.length + 2)}
      order by occurred_at, lat, lon`,
    [...ids, start, tail?.end ?? end],
  );
  const rows =
    gap || tail
      ? found.filter((row) => {
          const time = Number(row.at);
          if (gap && time >= gap.start && time < gap.end) return false;
          return time < end || (tail && time >= tail.start);
        })
      : found;
  const wants = (field: string) => onDemand?.includes(field);
  const known = rows.map((row): Raw => {
    const { lat: _lat, lon: _lon, temperatureC, precipitationMm, iceRisk, ...one } = row;
    return {
      ...one,
      /// A missing value is left out: kept as null, a filter would read it as 0.
      ...(wants('temperatureC') && temperatureC !== null ? { temperatureC } : {}),
      ...(wants('precipitationMm') && precipitationMm !== null ? { precipitationMm } : {}),
      ...(wants('iceRisk') && typeof iceRisk === 'boolean'
        ? { iceRisk: iceRisk ? 'yes' : 'no' }
        : {}),
      day: dayIn(Number(one.at), zone),
      onBoard: one.onBoard ? 'yes' : 'no',
      events: 1,
    };
  });
  if (!wants('place')) return known;
  const places = [
    ...placesOf(
      rows.map(({ lat, lon }) => ({ lat, lon, events: 1 })),
      resolution,
    ).values(),
  ];
  const streets = await addresses(places.map((place) => place.busiest));
  const names = new Map(
    places.map((place, i) => [place.cell, placeName(place, streets[i] ?? null)]),
  );
  return known.map((one, i) => ({
    ...one,
    place: names.get(cellAt(rows[i]?.lat, rows[i]?.lon, resolution) ?? '') ?? NO_PLACE,
  }));
}
