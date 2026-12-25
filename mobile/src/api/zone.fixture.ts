// Zone, zone group and visit fixtures for the zone screens and their read-only fixture answers.
import type { UnitGroup, Zone, ZoneGroup, ZoneVisit } from './schema';

const WHEN = '2026-12-25T06:00:00.000Z';
export const ZONES: Zone[] = [
  {
    id: 'fixture-yard',
    name: 'Depot yard',
    shape: { kind: 'circle', lat: 36.72, lon: -4.52, radiusM: 180 },
    colour: '#007aff',
    description: 'Parking apron beside the workshop',
    unitGroups: [],
    zoneGroups: ['fixture-zg-deliveries'],
    unitsInside: 2,
    createdAt: WHEN,
    updatedAt: WHEN,
  },
  {
    id: 'fixture-road',
    name: 'Quay road',
    shape: {
      kind: 'line',
      widthM: 24,
      points: [
        { lat: 36.7, lon: -4.53 },
        { lat: 36.71, lon: -4.52 },
        { lat: 36.715, lon: -4.51 },
      ],
    },
    colour: '#34c759',
    description: 'Narrow access road',
    unitGroups: ['fixture-ug-vans'],
    zoneGroups: [],
    unitsInside: 0,
    createdAt: WHEN,
    updatedAt: WHEN,
  },
  {
    id: 'fixture-port',
    name: 'Port apron',
    shape: {
      kind: 'polygon',
      parts: [
        {
          points: [
            { lat: 36.69, lon: -4.55 },
            { lat: 36.69, lon: -4.5 },
            { lat: 36.7, lon: -4.5 },
            { lat: 36.7, lon: -4.55 },
          ],
          holes: [
            [
              { lat: 36.694, lon: -4.54 },
              { lat: 36.694, lon: -4.52 },
              { lat: 36.697, lon: -4.52 },
              { lat: 36.697, lon: -4.54 },
            ],
          ],
        },
        {
          points: [
            { lat: 36.68, lon: -4.53 },
            { lat: 36.68, lon: -4.51 },
            { lat: 36.685, lon: -4.52 },
          ],
          holes: [],
        },
      ],
    },
    colour: '#ff9500',
    description: null,
    unitGroups: ['fixture-ug-vans', 'fixture-ug-trucks'],
    zoneGroups: ['fixture-zg-deliveries'],
    unitsInside: 1,
    createdAt: WHEN,
    updatedAt: WHEN,
  },
];
export const UNIT_GROUPS: UnitGroup[] = [
  { id: 'fixture-ug-vans', name: 'Vans', unitIds: ['fixture-1'], createdAt: WHEN },
  { id: 'fixture-ug-trucks', name: 'Trucks', unitIds: ['fixture-2'], createdAt: WHEN },
];
export const ZONE_GROUPS: ZoneGroup[] = [
  {
    id: 'fixture-zg-deliveries',
    name: 'Deliveries',
    zoneIds: ['fixture-yard', 'fixture-port'],
    createdAt: WHEN,
  },
];
export const VISITS: ZoneVisit[] = [
  {
    unitId: 'fixture-1',
    unitName: 'Evidence vehicle 1',
    zoneId: 'fixture-yard',
    zoneName: 'Depot yard',
    enteredAt: '2026-12-25T05:30:00.000Z',
    leftAt: null,
    dwellS: 1800,
  },
  {
    unitId: 'fixture-2',
    unitName: 'Evidence vehicle 2',
    zoneId: 'fixture-yard',
    zoneName: 'Depot yard',
    enteredAt: '2026-12-25T03:00:00.000Z',
    leftAt: '2026-12-25T03:45:00.000Z',
    dwellS: 2700,
  },
];
