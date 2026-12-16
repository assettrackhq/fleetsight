// Routes the demo's rounds over the real road network once, so a demo unit drives streets rather
// than straight lines between corners. Writes the server demo's rings and the console mock's trips
// and live rounds. Needs the network: OSRM's public router (router.project-osrm.org) answers from
// OpenStreetMap. Rerun only when DEPOTS, the mock's STREETS or its HOMES change; the output is committed.
import { writeFileSync } from 'node:fs';
import { HOMES } from '../../web/src/mock/fixtures/homes.ts';
import { DEPOTS } from '../src/demo/depots.js';

type Point = [lat: number, lon: number];

const SERVER_PATH = new URL('../src/demo/roads.json', import.meta.url);
const MOCK_PATH = new URL('../../web/src/mock/roads.json', import.meta.url);

/// Where the console mock's STREETS are, in its order: trip n runs from STREETS[k] to STREETS[k + 1].
const STREETS: [name: string, at: Point][] = [
  ['1300 NW 22nd St, Miami', [25.7983, -80.2172]],
  ['I-95 northbound, North Miami', [25.8705, -80.2063]],
  ['3501 NW 7th Ave, Miami', [25.808, -80.209]],
  ['2001 Biscayne Blvd, Miami', [25.795, -80.1885]],
  ['901 Brickell Ave, Miami', [25.7655, -80.1915]],
  ['1015 N America Way, PortMiami', [25.7783, -80.1782]],
];

/// Points closer to the line than this are dropped: a few metres is under GPS noise, and it keeps
/// the files a tenth of OSRM's full geometry.
const TOLERANCE_M = 4;

/// How far from its centre a console unit's round reaches, north, west, south and east: a few
/// kilometres of streets, a couple of minutes of driving at town speeds.
const ROUND_M = 600;

/// A route that comes back this close to where it was has driven a spur: into a dead end and out
/// the same way, which reads as a fault on a map.
const SPUR_M = 25;

/// The longest stretch counted as a spur rather than a part of the route: well under a round, whose
/// four sides are about 850 m each.
const DETOUR_M = 1200;

async function route(stops: Point[], { round = false } = {}): Promise<Point[]> {
  const where = stops.map(([lat, lon]) => `${lon},${lat}`).join(';');
  // A round must not turn back at its waypoints; a trip between two addresses may have to.
  const straight = round ? '&continue_straight=true' : '';
  const url = `https://router.project-osrm.org/route/v1/driving/${where}?overview=full&geometries=geojson${straight}`;
  const res = await fetch(url, { headers: { 'user-agent': 'fleetsight-demo-roads' } });
  const body = (await res.json()) as {
    code: string;
    routes?: { geometry: { coordinates: [number, number][] } }[];
  };
  const line = body.routes?.[0]?.geometry.coordinates;
  if (body.code !== 'Ok' || !line) throw new Error(`OSRM ${res.status} ${body.code} for ${where}`);
  // A pause between calls: the public router is a shared demo server.
  await new Promise((done) => setTimeout(done, 1100));
  const path = line.map(([lon, lat]): Point => [fixed(lat), fixed(lon)]);
  return simplify(round ? closeRing(unspur(path)) : unspur(path));
}

const fixed = (n: number) => Math.round(n * 1e5) / 1e5;

function metres(a: Point, b: Point): number {
  const kx = 111_320 * Math.cos((a[0] * Math.PI) / 180);
  return Math.hypot((b[1] - a[1]) * kx, (b[0] - a[0]) * 110_540);
}

/// Cuts every stretch that leaves a point and comes back to it within DETOUR_M of driving: a dead
/// end driven in and out, or a block circled to turn round. Scanning forward and taking the latest
/// return keeps the cut at the fork, where the spur leaves the through road.
function unspur(path: Point[]): Point[] {
  const out = [...path];
  for (let i = 0; i < out.length - 2; i += 1) {
    let driven = 0;
    let back = -1;
    for (let j = i + 1; j < out.length; j += 1) {
      driven += metres(out[j - 1]!, out[j]!);
      if (driven > DETOUR_M) break;
      if (driven > 2 * SPUR_M && metres(out[i]!, out[j]!) < SPUR_M) back = j;
    }
    if (back > 0) out.splice(i + 1, back - i - 1);
  }
  return out;
}

/// A round ends where it started, so a spur can also sit across the join: the router reaches the
/// northern tip down one side of a street and leaves it up the same street. Trims both ends back
/// to the fork and closes the ring there.
function closeRing(path: Point[]): Point[] {
  let best: [number, number] = [0, path.length - 1];
  let head = 0;
  for (let a = 0; a < path.length && head <= DETOUR_M; a += 1) {
    if (a > 0) head += metres(path[a - 1]!, path[a]!);
    let tail = 0;
    for (let b = path.length - 1; b > a + 2 && head + tail <= DETOUR_M; b -= 1) {
      if (b < path.length - 1) tail += metres(path[b + 1]!, path[b]!);
      if (metres(path[a]!, path[b]!) < SPUR_M) best = [a, b];
    }
  }
  const [a, b] = best;
  return [...path.slice(a, b + 1), path[a]!];
}

/// A diamond of four waypoints round a centre, `size` metres out and turned `turn` degrees from
/// north, starting and ending at its first tip.
function diamond([lat, lon]: Point, size: number, turn: number): Point[] {
  const kx = 111_320 * Math.cos((lat * Math.PI) / 180);
  const tips = [0, 270, 180, 90].map((deg): Point => {
    const rad = ((deg + turn) * Math.PI) / 180;
    return [lat + (size * Math.cos(rad)) / 110_540, lon + (size * Math.sin(rad)) / kx];
  });
  return [...tips, tips[0]!];
}

/// Turns sharper than 150 degrees, the join included: a car on the map doubling back on itself.
function reversals(ring: Point[]): number {
  const bearing = (a: Point, b: Point) =>
    (Math.atan2((b[1] - a[1]) * Math.cos((a[0] * Math.PI) / 180), b[0] - a[0]) * 180) / Math.PI;
  const n = ring.length - 1;
  let count = 0;
  for (let i = 0; i < n; i += 1) {
    const [a, b, c] = [ring[(i - 1 + n) % n]!, ring[i]!, ring[(i + 1) % n]!];
    const turn = Math.abs(bearing(a, b) - bearing(b, c));
    if (Math.min(turn, 360 - turn) > 150) count += 1;
  }
  return count;
}

/// Where the streets round a centre do not close a diamond without doubling back, a smaller,
/// larger or turned one usually does; the first clean one wins, else the one that doubles back least.
const SHAPES: [size: number, turn: number][] = [
  [ROUND_M, 0],
  [ROUND_M, 45],
  [ROUND_M * 0.75, 0],
  [ROUND_M * 1.33, 0],
  [ROUND_M * 0.75, 45],
  [ROUND_M * 1.33, 45],
];

/// Where no shape closes, the centre sits among dead ends at the edge of town; this far towards
/// the middle of the fleet there are streets.
const INWARD_M = 1000;
const MIDDLE: Point = [25.79, -80.25];

async function roundAt(centre: Point): Promise<Point[]> {
  let best: Point[] = [];
  let worst = Number.POSITIVE_INFINITY;
  const towards = Math.min(1, INWARD_M / metres(centre, MIDDLE));
  const inward: Point = [
    centre[0] + (MIDDLE[0] - centre[0]) * towards,
    centre[1] + (MIDDLE[1] - centre[1]) * towards,
  ];
  for (const at of [centre, inward]) {
    for (const [size, turn] of SHAPES) {
      const ring = await route(diamond(at, size, turn), { round: true });
      const count = reversals(ring);
      if (count < worst) [best, worst] = [ring, count];
      if (count === 0) return best;
    }
  }
  return best;
}

/// Douglas–Peucker on a local flat projection, which is exact enough over a city.
function simplify(path: Point[]): Point[] {
  const kx = 111_320 * Math.cos(((path[0]?.[0] ?? 0) * Math.PI) / 180);
  const ky = 110_540;
  const off = (p: Point, a: Point, b: Point): number => {
    const [px, py, ax, ay, bx, by] = [
      p[1] * kx,
      p[0] * ky,
      a[1] * kx,
      a[0] * ky,
      b[1] * kx,
      b[0] * ky,
    ];
    const len = Math.hypot(bx - ax, by - ay);
    if (len === 0) return Math.hypot(px - ax, py - ay);
    return Math.abs((bx - ax) * (ay - py) - (ax - px) * (by - ay)) / len;
  };
  const keep = new Array<boolean>(path.length).fill(false);
  keep[0] = keep[path.length - 1] = true;
  const stack: [number, number][] = [[0, path.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop()!;
    let far = -1;
    let worst = TOLERANCE_M;
    for (let k = i + 1; k < j; k += 1) {
      const d = off(path[k]!, path[i]!, path[j]!);
      if (d > worst) [far, worst] = [k, d];
    }
    if (far < 0) continue;
    keep[far] = true;
    stack.push([i, far], [far, j]);
  }
  return path.filter((_, k) => keep[k]);
}

const rings: Record<string, Point[]> = {};
for (const depot of DEPOTS) {
  rings[depot.city] = await route([...depot.ring, depot.ring[0]!]);
  console.log(`${depot.city}: ${rings[depot.city]!.length} points`);
}
writeFileSync(SERVER_PATH, `${JSON.stringify(rings)}\n`);

const legs = [];
for (let k = 0; k < STREETS.length; k += 1) {
  const [from, a] = STREETS[k]!;
  const [to, b] = STREETS[(k + 1) % STREETS.length]!;
  legs.push({ from, to, path: await route([a, b]) });
  console.log(`${from} → ${to}: ${legs.at(-1)!.path.length} points`);
}
const rounds: Record<string, Point[]> = {};
for (const [id, centre] of Object.entries(HOMES)) {
  rounds[id] = await roundAt(centre);
  console.log(`round ${id}: ${rounds[id]!.length} points, ${reversals(rounds[id]!)} reversals`);
}
writeFileSync(MOCK_PATH, `${JSON.stringify({ legs, rounds })}\n`);
console.log(`wrote ${SERVER_PATH.pathname} and ${MOCK_PATH.pathname}`);
