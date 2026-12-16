import { cameraHealthOf, type TripSettings } from '@fleetsight/contract';
import type { Unit, UnitGroup, Zone, ZoneGroup, ZoneVisit } from '@/api';
import { contains } from '@/domain/geofence';
import { scopeIds as scopeOf } from '@/domain/unitGroups';

import { back, DAY, HOUR, MIN, pick } from './time.js';

/** The install's trip detection defaults, the server's shipped limits. */
export const TRIP_DEFAULTS: TripSettings = {
  detection: 'ignition',
  movingKmh: 3,
  stillSeconds: 120,
  minMovingSeconds: 60,
  shortestSeconds: 120,
  leastKm: 0.3,
  idleShortestSeconds: 300,
  gapMinutes: 15,
};

export const STREETS = [
  '1300 NW 22nd St, Miami',
  'I-95 northbound, North Miami',
  '3501 NW 7th Ave, Miami',
  '2001 Biscayne Blvd, Miami',
  '901 Brickell Ave, Miami',
  '1015 N America Way, PortMiami',
];

/** Six units, each telling a different story: moving, idling, parked, and one gone quiet. */
export const units: Unit[] = [
  unit('v1', 'Van 3', 'ABC 123', 'moving', {
    position: { latitude: 25.8107, longitude: -80.24, speed: 54 },
    openEvents: 3,
  }),
  unit('v2', 'Car 7', 'DEF 456', 'idle', {
    icon: 'car',
    position: { latitude: 25.858, longitude: -80.278, speed: 0 },
    openEvents: 1,
  }),
  unit('v3', 'Truck 1', 'GHI 789', 'moving', {
    icon: 'truck',
    position: { latitude: 25.8705, longitude: -80.2063, speed: 81 },
    openEvents: 0,
  }),
  unit('v4', 'Pickup 9', 'JKL 012', 'stopped', {
    icon: 'pickup',
    position: { latitude: 25.7775, longitude: -80.172, speed: 0 },
    openEvents: 2,
  }),
  unit('v5', 'Truck 4', 'MNO 345', 'moving', {
    icon: 'truck',
    position: { latitude: 25.81, longitude: -80.335, speed: 38 },
    openEvents: 0,
  }),
  unit('v6', 'Van 12', 'PQR 678', 'offline', {
    position: { latitude: 25.766, longitude: -80.219, speed: 0 },
    openEvents: 1,
  }),
  ...crowd(24),
];

/**
 * The rest of the fleet, so the map and the lists look like a working day: spread over the
 * Miami area, mostly on the road, a few parked and two gone quiet. Placement is a fixed
 * scatter, not random, so every reload draws the same fleet.
 */
function crowd(n: number): Unit[] {
  const kinds = [
    { name: 'Van', icon: 'van' },
    { name: 'Truck', icon: 'truck' },
    { name: 'Car', icon: 'car' },
    { name: 'Pickup', icon: 'pickup' },
  ] as const;
  const states: Unit['status'][] = ['moving', 'moving', 'moving', 'idle', 'moving', 'stopped'];
  return Array.from({ length: n }, (_, k) => {
    const i = k + 7;
    const kind = pick([...kinds], k);
    const letters = String.fromCharCode(65 + (k % 26), 65 + ((k * 7) % 26), 65 + ((k * 11) % 26));
    return unit(
      `v${i}`,
      `${kind.name} ${20 + k}`,
      `${letters} ${100 + ((k * 389) % 900)}`,
      k % 11 === 5 ? 'offline' : pick(states, k),
      {
        icon: kind.icon,
        position: {
          latitude: 25.7 + ((k * 0.0372) % 0.2),
          // West of the bay, so nobody parks in the water.
          longitude: -80.36 + ((k * 0.0613) % 0.17),
          speed: 35 + ((k * 13) % 50),
        },
        openEvents: k % 4,
      },
    );
  });
}

/** Three groups that overlap: the depot's van, pickup and truck, every truck, every van. */
export const unitGroups: UnitGroup[] = [
  { id: 'g1', name: 'Miami depot', unitIds: ['v1', 'v3', 'v4'], createdAt: back(200 * DAY) },
  { id: 'g2', name: 'Trucks', unitIds: idsOf('truck'), createdAt: back(200 * DAY) },
  { id: 'g3', name: 'Vans', unitIds: idsOf('van'), createdAt: back(200 * DAY) },
];

function idsOf(icon: Unit['icon']): string[] {
  return units.filter((u) => u.icon === icon).map((u) => u.id);
}

/** The units a scope means over the demo's groups, as the console reads it; null is every unit. */
export const scopeIds = (unitIds: string[] = [], groupIds: string[] = []) =>
  scopeOf(unitIds, groupIds, unitGroups);

export function unit(
  id: string,
  name: string,
  plate: string,
  status: Unit['status'],
  { position, ...over }: Partial<Omit<Unit, 'position'>> & { position?: Partial<Unit['position']> },
): Unit {
  const i = Number(id.slice(1));
  const offline = status === 'offline';
  const made: Omit<Unit, 'cameraHealth'> = {
    id,
    name,
    plate,
    vin: i % 2 ? `YV2RT40A0NB${String(100000 + i * 7919).slice(0, 6)}` : '',
    ident: `86170${20000 + i * 137}`,
    model: i % 3 === 0 ? 'JC450' : 'JC400P',
    icon: 'van',
    color: 'blue',
    position: {
      latitude: 25.78,
      longitude: -80.21,
      speed: 0,
      direction: (i * 57) % 360,
      satellites: offline ? 0 : 8 + (i % 5),
      ...position,
    },
    odometerKm: 40_000 + i * 18_432,
    acc: status === 'moving' || status === 'idle',
    lastSeenAt: offline ? back(31 * HOUR) : back(i * MIN),
    connected: !offline,
    lastActiveAt: offline ? back(31 * HOUR) : back(i * MIN),
    protocol: 'jt808',
    cameraChannels: i % 3 === 0 ? 4 : 2,
    cameraSd: offline ? 'unknown' : i === 4 ? 'failing' : 'ok',
    cameraObstructed: i === 2,
    cameraLostChannels: i === 3 ? [2] : [],
    cameraLastClipAt: offline ? back(32 * HOUR) : back(i * HOUR),
    cameraClockOffsetMin: null,
    cameraClockSource: null,
    cameraHealthAt: offline ? back(32 * HOUR) : back(i * HOUR),
    cameraSdSince: i === 4 ? back(3 * 24 * HOUR) : null,
    cameraObstructedSince: i === 2 ? back(5 * HOUR) : null,
    cameraLostSince: i === 3 ? { 2: back(26 * HOUR) } : {},
    channels: [
      { name: 'Road', on: true },
      { name: 'Cabin', on: i !== 5 },
      ...(i % 3 === 0
        ? [
            { name: 'Rear', on: true },
            { name: 'Load', on: true },
          ]
        : []),
    ],
    createdAt: back(300 * DAY),
    status,
    stateMs:
      status === 'moving'
        ? (23 + i * 4) * MIN
        : status === 'idle'
          ? 14 * MIN
          : status === 'offline'
            ? 31 * HOUR
            : 5 * HOUR,
    address: pick(STREETS, i),
    distanceTodayKm: offline ? 0 : 42 + i * 17,
    engineHours: 1840 + i * 517,
    dataMonthBytes: (120 + i * 46) * 1024 * 1024,
    dataTotalBytes: (1800 + i * 320) * 1024 * 1024,
    openEvents: 0,
    fix: !offline,
    zones: [],
    trip: {
      settings: { ...TRIP_DEFAULTS },
      own: [],
      ignitionSensor: true,
    },
    ...over,
  };
  /// The server's own rule.
  return { ...made, cameraHealth: cameraHealthOf(made) };
}

/** A zone as the demo keeps it: what it is inside and the groups it is in are read off the rest. */
export type StoredZone = Omit<Zone, 'unitsInside' | 'zoneGroups'>;

/** The demo's places; `unitsInside` is counted from the units where they stand, on each read. */
export const zones: StoredZone[] = [
  {
    id: 'z1',
    name: 'North depot',
    // Wider than the loop live.ts drives Car 7 round this spot, so it stays inside.
    shape: { kind: 'circle', lat: 25.858, lon: -80.278, radiusM: 900 },
    colour: '#3f6fd8',
    description: null,
    unitGroups: [],
    createdAt: back(120 * DAY),
    updatedAt: back(120 * DAY),
  },
  {
    id: 'z2',
    name: 'Harbour yard',
    shape: {
      kind: 'polygon',
      parts: [
        {
          points: [
            { lat: 25.7795, lon: -80.176 },
            { lat: 25.78, lon: -80.169 },
            { lat: 25.7755, lon: -80.168 },
            { lat: 25.775, lon: -80.1752 },
          ],
          holes: [],
        },
      ],
    },
    colour: '#f0782f',
    description: 'Loading bays and the gate',
    unitGroups: ['g2'],
    createdAt: back(60 * DAY),
    updatedAt: back(9 * DAY),
  },
  {
    id: 'z3',
    name: 'NW 36th St',
    // Through where Van 3 drives, so it is on the road.
    shape: {
      kind: 'line',
      points: [
        { lat: 25.8105, lon: -80.26 },
        { lat: 25.8107, lon: -80.24 },
        { lat: 25.8108, lon: -80.22 },
      ],
      widthM: 60,
    },
    colour: '#2f9e6b',
    description: null,
    unitGroups: [],
    createdAt: back(30 * DAY),
    updatedAt: back(30 * DAY),
  },
];

/** One group, so the tab has something in it; members by zone id. */
export const zoneGroups: ZoneGroup[] = [
  { id: 'zg1', name: 'Yards', zoneIds: ['z1', 'z2'], createdAt: back(60 * DAY) },
];

/** Whether a zone applies to a unit by its groups and the unit's last fix is inside it. */
const covers = (z: StoredZone, u: Unit) =>
  scopeIds([], z.unitGroups)?.includes(u.id) !== false &&
  contains(z.shape, { lat: u.position.latitude, lon: u.position.longitude });

export const withInside = (z: StoredZone): Zone => ({
  ...z,
  zoneGroups: zoneGroups.filter((g) => g.zoneIds.includes(z.id)).map((g) => g.id),
  unitsInside: units.filter((u) => covers(z, u)).length,
});

/** A unit as the server answers it: with the zones it stands in now, by name. */
export const withZones = (u: Unit): Unit => ({
  ...u,
  zones: zones
    .filter((z) => covers(z, u))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(({ id, name, colour }) => ({ id, name, colour })),
});

/** Days of visits the demo makes up for a zone. */
const VISIT_DAYS = 10;

/**
 * A zone's visits, newest first: an open one for each unit inside it now, and a stay a day by each
 * unit it applies to, at its own hour and for its own length.
 */
export function visitsOf(z: StoredZone): ZoneVisit[] {
  const now = Date.now();
  const applies = units.filter((u) => scopeIds([], z.unitGroups)?.includes(u.id) !== false);
  const row = (u: Unit, enteredAt: number, leftAt: number | null): ZoneVisit => ({
    unitId: u.id,
    unitName: u.name,
    zoneId: z.id,
    zoneName: z.name,
    enteredAt: new Date(enteredAt).toISOString(),
    leftAt: leftAt === null ? null : new Date(leftAt).toISOString(),
    dwellS: Math.round(((leftAt ?? now) - enteredAt) / 1000),
  });
  const open = applies.filter((u) => covers(z, u)).map((u) => row(u, now - u.stateMs, null));
  const past = applies.flatMap((u, i) =>
    Array.from({ length: VISIT_DAYS }, (_, d) => {
      const enteredAt = Date.parse(back((d + 1) * DAY)) + ((i * 97 + d * 53) % (14 * 60)) * MIN;
      return row(u, enteredAt, enteredAt + (12 + ((i * 37 + d * 23) % 150)) * MIN);
    }),
  );
  return [...open, ...past].sort((a, b) => b.enteredAt.localeCompare(a.enteredAt));
}
