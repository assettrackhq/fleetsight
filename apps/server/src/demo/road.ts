// A demo unit's round as the streets run it, from roads.json (`pnpm gen:roads`).
// Road data © OpenStreetMap contributors (ODbL), routed by OSRM.

import { haversineDistance } from 'fleet-telematics-engine';
import roads from './roads.json' with { type: 'json' };

export interface Spot {
  lat: number;
  lon: number;
  headingDeg: number;
}

export interface Road {
  /// The round's length in metres.
  length: number;
  /// Where a unit is `metres` into the round; past the end it goes round again.
  at(metres: number): Spot;
}

const built = new Map<string, Road>();

export function roadOf(city: string): Road {
  const known = built.get(city);
  if (known) return known;
  const path = (roads as Record<string, number[][]>)[city] as [number, number][] | undefined;
  if (!path || path.length < 2) throw new Error(`no road for ${city}: run pnpm gen:roads`);
  const road = walk(path);
  built.set(city, road);
  return road;
}

function walk(path: [number, number][]): Road {
  const from = [0];
  for (let i = 1; i < path.length; i += 1) {
    const [a, b] = [path[i - 1]!, path[i]!];
    from.push(from[i - 1]! + haversineDistance(a[0], a[1], b[0], b[1]));
  }
  const length = from.at(-1)!;
  return {
    length,
    at(metres) {
      const m = ((metres % length) + length) % length;
      let low = 0;
      let high = from.length - 1;
      while (high - low > 1) {
        const mid = (low + high) >> 1;
        if (from[mid]! <= m) low = mid;
        else high = mid;
      }
      const [a, b] = [path[low]!, path[high]!];
      const span = from[high]! - from[low]!;
      const t = span > 0 ? (m - from[low]!) / span : 0;
      return {
        lat: Math.round((a[0] + (b[0] - a[0]) * t) * 1e6) / 1e6,
        lon: Math.round((a[1] + (b[1] - a[1]) * t) * 1e6) / 1e6,
        headingDeg: headingOf(a, b),
      };
    },
  };
}

/// Compass heading, 0 north and clockwise; a degree of longitude shrinks by cos(latitude).
function headingOf(a: [number, number], b: [number, number]): number {
  const north = b[0] - a[0];
  const east = (b[1] - a[1]) * Math.cos((a[0] * Math.PI) / 180);
  return Math.round(((Math.atan2(east, north) * 180) / Math.PI + 360) % 360);
}
