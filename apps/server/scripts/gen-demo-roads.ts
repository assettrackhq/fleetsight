// Routes the demo's rounds over the real road network once, so a demo unit drives streets rather
// than straight lines between corners. Writes the server demo's rings and the console mock's trips.
// Needs the network: OSRM's public router (router.project-osrm.org) answers from OpenStreetMap.
// Rerun only when DEPOTS or the mock's STREETS change; the output is committed.
import { writeFileSync } from 'node:fs';
import { DEPOTS } from '../src/demo/depots.js';

type Point = [lat: number, lon: number];

const SERVER_PATH = new URL('../src/demo/roads.json', import.meta.url);
const MOCK_PATH = new URL('../../web/src/mock/roads.json', import.meta.url);

/// Where the console mock's STREETS are, in its order: trip n runs from STREETS[k] to STREETS[k + 1].
const STREETS: [name: string, at: Point][] = [
  ['Hisingsleden 42, Göteborg', [57.71934, 11.86331]],
  ['E6 södergående, Kungälv', [57.8705, 11.9805]],
  ['Ringögatan 11, Göteborg', [57.7206, 11.96269]],
  ['Marieholmsgatan 3, Göteborg', [57.75539, 12.00273]],
  ['Gamlestadsvägen 18, Göteborg', [57.73236, 12.00677]],
  ['Ullevigatan 7, Göteborg', [57.70714, 11.98298]],
];

/// Points closer to the line than this are dropped: a few metres is under GPS noise, and it keeps
/// the files a tenth of OSRM's full geometry.
const TOLERANCE_M = 4;

async function route(stops: Point[]): Promise<Point[]> {
  const where = stops.map(([lat, lon]) => `${lon},${lat}`).join(';');
  const url = `https://router.project-osrm.org/route/v1/driving/${where}?overview=full&geometries=geojson`;
  const res = await fetch(url, { headers: { 'user-agent': 'fleetsight-demo-roads' } });
  const body = (await res.json()) as {
    code: string;
    routes?: { geometry: { coordinates: [number, number][] } }[];
  };
  const line = body.routes?.[0]?.geometry.coordinates;
  if (body.code !== 'Ok' || !line) throw new Error(`OSRM ${res.status} ${body.code} for ${where}`);
  // A pause between calls: the public router is a shared demo server.
  await new Promise((done) => setTimeout(done, 1100));
  return simplify(line.map(([lon, lat]) => [round(lat), round(lon)]));
}

const round = (n: number) => Math.round(n * 1e5) / 1e5;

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
writeFileSync(MOCK_PATH, `${JSON.stringify({ legs })}\n`);
console.log(`wrote ${SERVER_PATH.pathname} and ${MOCK_PATH.pathname}`);
