import { cameraHealthOf } from '@fleetsight-core/contract';
import type { Unit, UnitGroup, Zone } from '@/api';
import { contains } from '@/domain/geofence';
import { scopeIds as scopeOf } from '@/domain/unitGroups';

import { back, DAY, HOUR, MIN, pick } from './time.js';

export const STREETS = [
  'Hisingsleden 42, Göteborg',
  'E6 södergående, Kungälv',
  'Ringögatan 11, Göteborg',
  'Marieholmsgatan 3, Göteborg',
  'Gamlestadsvägen 18, Göteborg',
  'Ullevigatan 7, Göteborg',
];

/** Six units, each telling a different story: moving, idling, parked, and one gone quiet. */
export const units: Unit[] = [
  unit('v1', 'Van 3', 'ABC 123', 'moving', {
    position: { latitude: 57.7205, longitude: 11.9552, speed: 54 },
    openEvents: 3,
  }),
  unit('v2', 'Car 7', 'DEF 456', 'idle', {
    icon: 'car',
    position: { latitude: 57.7412, longitude: 12.0121, speed: 0 },
    openEvents: 1,
  }),
  unit('v3', 'Truck 1', 'GHI 789', 'moving', {
    icon: 'truck',
    position: { latitude: 57.8102, longitude: 11.9013, speed: 81 },
    openEvents: 0,
  }),
  unit('v4', 'Pickup 9', 'JKL 012', 'stopped', {
    icon: 'pickup',
    position: { latitude: 57.6902, longitude: 11.9711, speed: 0 },
    openEvents: 2,
  }),
  unit('v5', 'Truck 4', 'MNO 345', 'moving', {
    icon: 'truck',
    position: { latitude: 57.7651, longitude: 12.0788, speed: 38 },
    openEvents: 0,
  }),
  unit('v6', 'Van 12', 'PQR 678', 'offline', {
    position: { latitude: 57.7001, longitude: 11.9302, speed: 0 },
    openEvents: 1,
  }),
  ...crowd(24),
];

/**
 * The rest of the fleet, so the map and the lists look like a working day: spread over the
 * Göteborg area, mostly on the road, a few parked and two gone quiet. Placement is a fixed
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
          latitude: 57.62 + ((k * 0.0372) % 0.2),
          longitude: 11.82 + ((k * 0.0613) % 0.3),
          speed: 35 + ((k * 13) % 50),
        },
        openEvents: k % 4,
      },
    );
  });
}

/** Three groups that overlap: the depot's van, pickup and truck, every truck, every van. */
export const unitGroups: UnitGroup[] = [
  { id: 'g1', name: 'Göteborg depot', unitIds: ['v1', 'v3', 'v4'], createdAt: back(200 * DAY) },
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
      latitude: 57.7,
      longitude: 11.95,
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
    cameraChannels: i % 3 === 0 ? 4 : 2,
    cameraSd: offline ? 'unknown' : i === 4 ? 'failing' : 'ok',
    cameraObstructed: i === 2,
    cameraLostChannels: i === 3 ? [2] : [],
    cameraLastClipAt: offline ? back(32 * HOUR) : back(i * HOUR),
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
    ...over,
  };
  /// The server's own rule.
  return { ...made, cameraHealth: cameraHealthOf(made) };
}

/** The demo's places; `unitsInside` is counted from the units where they stand, on each read. */
export const zones: Omit<Zone, 'unitsInside'>[] = [
  {
    id: 'z1',
    name: 'North depot',
    shape: { kind: 'circle', lat: 57.7412, lon: 12.0121, radiusM: 400 },
    colour: '#3f6fd8',
    description: null,
    groups: [],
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
            { lat: 57.6935, lon: 11.9642 },
            { lat: 57.6941, lon: 11.9768 },
            { lat: 57.6874, lon: 11.9795 },
            { lat: 57.6861, lon: 11.9668 },
          ],
          holes: [],
        },
      ],
    },
    colour: '#f0782f',
    description: 'Loading bays and the gate',
    groups: ['g2'],
    createdAt: back(60 * DAY),
    updatedAt: back(9 * DAY),
  },
];

export const withInside = (z: Omit<Zone, 'unitsInside'>): Zone => ({
  ...z,
  unitsInside: units.filter(
    (u) =>
      scopeIds([], z.groups)?.includes(u.id) !== false &&
      contains(z.shape, { lat: u.position.latitude, lon: u.position.longitude }),
  ).length,
});
