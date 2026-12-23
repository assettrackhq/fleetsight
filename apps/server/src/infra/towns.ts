// Which town a position is near, from the file scripts/gen-towns.ts writes: no position leaves the
// install.

import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { haversineDistance } from 'fleet-telematics-engine';

const METRES_PER_KM = 1000;
/// A little under the true length, so the walk below never stops short of a nearer town.
const METRES_PER_DEGREE = 111_000;
const RADIANS = Math.PI / 180;
const POINTS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

type Towns = { lat: Float64Array; lon: Float64Array; name: string[] };
let loaded: Towns | null = null;

/// Read on first use: a command that names no position does not pay for it.
function towns(): Towns {
  if (loaded) return loaded;
  const file = readFileSync(new URL('../../data/towns.tsv.gz', import.meta.url));
  const rows = gunzipSync(file).toString().split('\n').slice(1);
  const lat = new Float64Array(rows.length);
  const lon = new Float64Array(rows.length);
  const name = rows.map((row, i) => {
    const [north, east, called] = row.split('\t');
    lat[i] = Number(north);
    lon[i] = Number(east);
    return called ?? '';
  });
  loaded = { lat, lon, name };
  return loaded;
}

/// The initial bearing of the great circle from one point to another, as one of eight points.
function pointOf(fromLat: number, fromLon: number, toLat: number, toLon: number): string {
  const east = (toLon - fromLon) * RADIANS;
  const y = Math.sin(east) * Math.cos(toLat * RADIANS);
  const x =
    Math.cos(fromLat * RADIANS) * Math.sin(toLat * RADIANS) -
    Math.sin(fromLat * RADIANS) * Math.cos(toLat * RADIANS) * Math.cos(east);
  return POINTS[(Math.round(Math.atan2(y, x) / (Math.PI / 4)) + 8) % 8] ?? '';
}

/// The degrees of longitude past which every point is farther than `metres` from this latitude: how
/// wide a circle of that radius is. All of them once the circle reaches a pole.
function widthOf(metres: number, lat: number): number {
  const across =
    Math.sin(Math.min(metres / METRES_PER_DEGREE, 90) * RADIANS) / Math.cos(lat * RADIANS);
  return across < 1 ? Math.asin(across) / RADIANS : 180;
}

/** "near Kungälv, 3 km N": the nearest town, and how far and which way from it the position is. */
export function nearTown(lat: number, lon: number): string {
  const all = towns();
  let from = 0;
  for (let to = all.lat.length; from < to; ) {
    const middle = (from + to) >> 1;
    if ((all.lat[middle] ?? 0) < lat) from = middle + 1;
    else to = middle;
  }
  let best = -1;
  let metres = Number.POSITIVE_INFINITY;
  let width = 180;
  // The file is sorted by latitude, so each way from the position ends where the latitude alone is
  // farther than the best town so far.
  for (const step of [-1, 1]) {
    for (let i = step < 0 ? from - 1 : from; i >= 0 && i < all.lat.length; i += step) {
      const townLat = all.lat[i] ?? 0;
      if (Math.abs(townLat - lat) * METRES_PER_DEGREE > metres) break;
      // Most towns at this latitude are out by longitude alone, which costs far less than a distance.
      const across = Math.abs((all.lon[i] ?? 0) - lon);
      if (Math.min(across, 360 - across) > width) continue;
      const away = haversineDistance(lat, lon, townLat, all.lon[i] ?? 0);
      if (away < metres) {
        metres = away;
        width = widthOf(away, lat);
        best = i;
      }
    }
  }
  const near = `near ${all.name[best]}`;
  const km = Math.round(metres / METRES_PER_KM);
  if (metres < METRES_PER_KM) return near;
  return `${near}, ${km} km ${pointOf(all.lat[best] ?? 0, all.lon[best] ?? 0, lat, lon)}`;
}
