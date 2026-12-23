// Where events cluster: every stored event with a position, counted over hexagons, the densest first.
import type { EventHotspots } from '@routly/contract';
import { and, count, eq, gte, isNotNull, lte, sql } from 'drizzle-orm';
import { cellToBoundary } from 'h3-js';
import { limits } from '../../config/limits.js';
import { db } from '../../db/client.js';
import { event } from '../../db/schema.js';
import { cellAt, placeName, placesOf } from '../../reports/fleet/events.js';
import { addressesAt } from '../core/index.js';
import { cardWindow } from './events.js';

/// Six decimals are a tenth of a metre.
const rounded = (lat: number, lon: number) => ({
  lat: Number(lat.toFixed(6)),
  lon: Number(lon.toFixed(6)),
});

/**
 * The same events a report grouped by place counts, so the two agree: on the board or not, and only
 * those of a unit the fleet still has. A hexagon is named from the events of every type in the
 * window, as the report names it before its filter, so picking a type renames nothing. Of two with
 * one count, the hexagon whose events began first leads: the positions are read in that order, as
 * the report reads its rows, and the sort leaves equals where they are.
 *
 * note: the hexagons are cut here from one row per distinct position, tens of thousands for a large
 * fleet's year; the h3 extension in Postgres is the upgrade path.
 */
export async function hotspots(
  input: Record<string, string | undefined>,
  zone: string,
): Promise<EventHotspots> {
  const { from, to } = cardWindow((key) => input[key], zone);
  const { resolution, places: most } = limits.hotspots;
  const asked = input.type ? eq(event.type, input.type) : sql`true`;
  const spots = await db
    .select({
      lat: event.lat,
      lon: event.lon,
      events: count(),
      asked: sql<number>`(count(*) filter (where ${asked}))::int`,
    })
    .from(event)
    .where(
      and(
        isNotNull(event.vehicleId),
        isNotNull(event.lat),
        isNotNull(event.lon),
        from ? gte(event.occurredAt, from) : undefined,
        lte(event.occurredAt, to),
      ),
    )
    .groupBy(event.lat, event.lon)
    .orderBy(sql`min(${event.occurredAt}) filter (where ${asked})`, event.lat, event.lon);

  const counts = new Map<string, number>();
  for (const { lat, lon, asked } of spots) {
    const cell = cellAt(lat, lon, resolution);
    if (cell && asked > 0) counts.set(cell, (counts.get(cell) ?? 0) + asked);
  }
  const places = placesOf(spots, resolution);
  const densest = [...counts]
    .sort(([, m], [, n]) => n - m)
    .slice(0, most)
    .map(([cell, events]) => ({ place: places.get(cell)!, events }));
  const addresses = await addressesAt(densest.map(({ place }) => place.busiest));
  return {
    hotspots: densest.map(({ place, events }, i) => ({
      cell: place.cell,
      events,
      name: placeName(place, addresses[i] ?? null),
      address: addresses[i] ?? null,
      centre: rounded(place.centre.lat, place.centre.lon),
      corners: cellToBoundary(place.cell).map(([lat, lon]) => rounded(lat, lon)),
    })),
    events: [...counts.values()].reduce((sum, n) => sum + n, 0),
  };
}
