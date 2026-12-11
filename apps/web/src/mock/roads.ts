// The streets a demo trip drives, from roads.json (`pnpm --filter @fleetsight-core/server gen:roads`).
// Road data © OpenStreetMap contributors (ODbL), routed by OSRM.
import data from './roads.json';

type Point = [lat: number, lon: number];

const R = 6_371_000;
const rad = (deg: number) => (deg * Math.PI) / 180;

function metresBetween(a: Point, b: Point): number {
  const h =
    Math.sin(rad(b[0] - a[0]) / 2) ** 2 +
    Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(rad(b[1] - a[1]) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export interface Leg {
  path: Point[];
  /// Metres from the start to each point of `path`.
  from: number[];
  length: number;
}

const legs = new Map<string, Leg>();
for (const leg of data.legs as { from: string; to: string; path: Point[] }[]) {
  const from = [0];
  for (let i = 1; i < leg.path.length; i += 1)
    from.push(from[i - 1]! + metresBetween(leg.path[i - 1]!, leg.path[i]!));
  legs.set(`${leg.from}|${leg.to}`, { path: leg.path, from, length: from.at(-1)! });
}

/** The road from one STREETS address to the next; every pair the trips use is in roads.json. */
export function legOf(from: string, to: string): Leg {
  const leg = legs.get(`${from}|${to}`);
  if (!leg) throw new Error(`no road from ${from} to ${to}: run gen:roads`);
  return leg;
}

/** Where a unit is `metres` into a leg, held at either end. */
export function pointOn(leg: Leg, metres: number): Point {
  const m = Math.min(Math.max(metres, 0), leg.length);
  let i = 1;
  while (i < leg.from.length - 1 && leg.from[i]! < m) i += 1;
  const [a, b] = [leg.path[i - 1]!, leg.path[i]!];
  const span = leg.from[i]! - leg.from[i - 1]!;
  const t = span > 0 ? (m - leg.from[i - 1]!) / span : 0;
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}
