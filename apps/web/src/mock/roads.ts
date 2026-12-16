// The streets a demo unit drives, from roads.json (`pnpm --filter @fleetsight/server gen:roads`):
// a leg for each trip between two STREETS addresses, and a round for each unit on the live map.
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

function measure(path: Point[]): Leg {
  const from = [0];
  for (let i = 1; i < path.length; i += 1)
    from.push(from[i - 1]! + metresBetween(path[i - 1]!, path[i]!));
  return { path, from, length: from.at(-1)! };
}

const legs = new Map<string, Leg>();
for (const leg of data.legs as { from: string; to: string; path: Point[] }[])
  legs.set(`${leg.from}|${leg.to}`, measure(leg.path));

const rounds = new Map<string, Leg>(
  Object.entries(data.rounds).map(([id, path]) => [id, measure(path as Point[])]),
);

/** The road from one STREETS address to the next; every pair the trips use is in roads.json. */
export function legOf(from: string, to: string): Leg {
  const leg = legs.get(`${from}|${to}`);
  if (!leg) throw new Error(`no road from ${from} to ${to}: run gen:roads`);
  return leg;
}

/** The closed round of streets a unit drives on the live map; every unit in HOMES has one. */
export function roundOf(unitId: string): Leg | undefined {
  return rounds.get(unitId);
}

/** The index of the point that ends the stretch of `leg` holding `m` metres. */
function stretchAt(leg: Leg, m: number): number {
  let i = 1;
  while (i < leg.from.length - 1 && leg.from[i]! < m) i += 1;
  return i;
}

/** Where a unit is `metres` into a leg, held at either end. */
export function pointOn(leg: Leg, metres: number): Point {
  const m = Math.min(Math.max(metres, 0), leg.length);
  const i = stretchAt(leg, m);
  const [a, b] = [leg.path[i - 1]!, leg.path[i]!];
  const span = leg.from[i]! - leg.from[i - 1]!;
  const t = span > 0 ? (m - leg.from[i - 1]!) / span : 0;
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

/** The leg's points strictly between two distances along it, each with its own distance. */
export function cornersBetween(leg: Leg, after: number, before: number): [Point, number][] {
  const out: [Point, number][] = [];
  for (let i = 0; i < leg.path.length; i += 1)
    if (leg.from[i]! > after && leg.from[i]! < before) out.push([leg.path[i]!, leg.from[i]!]);
  return out;
}

/** Where and which way, in degrees clockwise from north, a unit is `metres` round a round. */
export function spotOn(round: Leg, metres: number): { at: Point; heading: number } {
  const m = ((metres % round.length) + round.length) % round.length;
  const i = stretchAt(round, m);
  const [a, b] = [round.path[i - 1]!, round.path[i]!];
  const east = (b[1] - a[1]) * Math.cos(rad(a[0]));
  const heading = (Math.round((Math.atan2(east, b[0] - a[0]) * 180) / Math.PI) + 360) % 360;
  return { at: pointOn(round, m), heading };
}
