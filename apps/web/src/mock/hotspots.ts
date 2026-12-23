import type { EventHotspot, EventHotspots, EventRow } from '@/api';

/** The demo's places, densest first: a grid of about 300 m, each square drawn as a hexagon round it. */
export function placesOf(rows: EventRow[]): EventHotspot[] {
  const cells = new Map<string, EventRow[]>();
  for (const row of rows) {
    const { latitude, longitude } = row.event.position;
    if (latitude === null || longitude === null) continue;
    const cell = `${(Math.round(latitude / 0.003) * 0.003).toFixed(4)}, ${(Math.round(longitude / 0.005) * 0.005).toFixed(4)}`;
    cells.set(cell, [...(cells.get(cell) ?? []), row]);
  }
  const ranked = [...cells].sort(([, a], [, b]) => b.length - a.length);
  return ranked.map(([cell, inside]) => {
    const [latitude, longitude] = cell.split(', ').map(Number) as [number, number];
    const address = inside[0]?.event.address ?? null;
    return {
      cell,
      events: inside.length,
      name: address ? `${address} · ${cell}` : cell,
      address,
      centre: { lat: latitude, lon: longitude },
      corners: Array.from({ length: 6 }, (_, i) => ({
        lat: latitude + 0.0018 * Math.sin((Math.PI / 3) * i),
        lon: longitude + 0.0034 * Math.cos((Math.PI / 3) * i),
      })),
    };
  });
}

/** What the demo map shows: the ten densest places, and the events of all of them. */
export function hotspotsOf(rows: EventRow[]): EventHotspots {
  const places = placesOf(rows);
  return {
    events: places.reduce((sum, one) => sum + one.events, 0),
    hotspots: places.slice(0, 10),
  };
}
