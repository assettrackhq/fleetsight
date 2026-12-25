import { describe, expect, test } from 'vitest';
import { requestPath } from '@/api/fixtures';
import { navigationReads, screenReads } from '@/api/navigation.fixture';
import type { UnitGroup, Zone, ZoneGroup, ZoneVisit } from '@/api/schema';
import {
  UNITS_EVERY,
  VISITS_OVERLAP_NOTE,
  visitDurationMs,
  visitIsOpen,
  zoneGroupMemberships,
  zoneNames,
  zoneOutlines,
  zoneSeats,
  zoneShapeFacts,
  zonesInGroup,
  zoneUnitApplications,
} from './zones';

const fixtureAnswer = <T>(path: string): T => {
  const fixture = [...navigationReads, ...screenReads].find((entry) => requestPath(entry) === path);
  if (!fixture) throw new Error(`Missing fixture ${path}`);
  return fixture.answer as T;
};
const fixtureZones = fixtureAnswer<{ zones: Zone[] }>('/v1/zones').zones;
const byKind = (kind: Zone['shape']['kind']) => {
  const zone = fixtureZones.find((item) => item.shape.kind === kind);
  if (!zone) throw new Error(`Missing ${kind} fixture`);
  return zone;
};

describe('zone map geometry and text facts for every shape fixture', () => {
  test('draws a circle as a closed ring, names its centre and states its radius', () => {
    const zone = byKind('circle');
    const outlines = zoneOutlines([zone]);
    const feature = outlines.features[0];
    if (!feature) throw new Error('Expected a feature');
    if (feature.geometry.type !== 'MultiPolygon') throw new Error('Expected a MultiPolygon');
    const polygon = feature.geometry.coordinates[0]?.[0];
    if (!polygon) throw new Error('Expected a circle ring');
    expect(polygon).toHaveLength(65);
    expect(polygon[0]).toEqual(polygon[64]);
    expect(zoneShapeFacts(zone.shape)).toEqual({
      kind: 'circle',
      radiusM: 180,
      points: 0,
    });
    const name = zoneNames([zone]).features[0];
    expect(name?.geometry).toEqual({ type: 'Point', coordinates: [-4.52, 36.72] });
    expect(zoneSeats(zone)).toHaveLength(4);
  });

  test('draws a line as its route with a width band and states width and points', () => {
    const zone = byKind('line');
    const feature = zoneOutlines([zone]).features[0];
    expect(feature?.geometry.type).toBe('LineString');
    expect(feature?.geometry).toEqual({
      type: 'LineString',
      coordinates: [
        [-4.53, 36.7],
        [-4.52, 36.71],
        [-4.51, 36.715],
      ],
    });
    expect(Number(feature?.properties?.band)).toBeGreaterThan(0);
    expect(zoneShapeFacts(zone.shape)).toEqual({ kind: 'line', widthM: 24, points: 3 });
    expect(zoneSeats(zone)).toEqual([
      [-4.53, 36.7],
      [-4.52, 36.71],
      [-4.51, 36.715],
    ]);
  });

  test('draws a multi-part polygon with holes and counts every ring corner', () => {
    const zone = byKind('polygon');
    const shape = zone.shape;
    expect(shape.kind).toBe('polygon');
    if (shape.kind !== 'polygon') return;
    expect(shape.parts).toHaveLength(2);
    expect(shape.parts[0]?.holes).toHaveLength(1);
    expect(shape.parts[1]?.holes).toHaveLength(0);
    const geometry = zoneOutlines([zone]).features[0]?.geometry as GeoJSON.MultiPolygon;
    expect(geometry.type).toBe('MultiPolygon');
    expect(geometry.coordinates).toHaveLength(2);
    expect(geometry.coordinates[0]).toHaveLength(2);
    expect(geometry.coordinates[0]?.[1]?.[0]).toEqual(geometry.coordinates[0]?.[1]?.at(-1));
    expect(geometry.coordinates[1]).toHaveLength(1);
    expect(zoneShapeFacts(shape)).toEqual({
      kind: 'polygon',
      areas: 2,
      holes: 1,
      points: 11,
    });
    expect(zoneSeats(zone)).toHaveLength(7);
  });
});

describe('zones crossing the antimeridian', () => {
  const rounded = (ring: [number, number][]) =>
    ring.map(([lon, lat]) => [Number(lon.toFixed(6)), Number(lat.toFixed(6))]);

  test('unwraps polygon outlines and holes across 180 degrees for drawing and the camera', () => {
    const zone: Zone = {
      ...byKind('polygon'),
      id: 'crossing-polygon',
      name: 'Crossing polygon',
      shape: {
        kind: 'polygon',
        parts: [
          {
            points: [
              { lat: 0, lon: 179 },
              { lat: 0, lon: -179 },
              { lat: 1, lon: -179 },
              { lat: 1, lon: 179 },
            ],
            holes: [
              [
                { lat: 0.2, lon: 179.2 },
                { lat: 0.2, lon: -179.2 },
                { lat: 0.4, lon: -179.2 },
                { lat: 0.4, lon: 179.2 },
              ],
            ],
          },
        ],
      },
    };
    const geometry = zoneOutlines([zone]).features[0]?.geometry as GeoJSON.MultiPolygon;
    const outline = geometry.coordinates[0]?.[0] as [number, number][];
    const hole = geometry.coordinates[0]?.[1] as [number, number][];
    expect(rounded(outline)).toEqual([
      [179, 0],
      [181, 0],
      [181, 1],
      [179, 1],
      [179, 0],
    ]);
    expect(rounded(hole)).toEqual([
      [179.2, 0.2],
      [180.8, 0.2],
      [180.8, 0.4],
      [179.2, 0.4],
      [179.2, 0.2],
    ]);
    expect(zoneSeats(zone).every(([lon]) => lon >= 179 && lon <= 181)).toBe(true);
    expect(zoneNames([zone]).features[0]?.geometry).toEqual({
      type: 'Point',
      coordinates: [-180, 0.5],
    });
  });

  test('unwraps a line route across the antimeridian for drawing and camera seats', () => {
    const zone: Zone = {
      ...byKind('line'),
      id: 'crossing-line',
      shape: {
        kind: 'line',
        widthM: 24,
        points: [
          { lat: 10, lon: 179 },
          { lat: 10, lon: -179 },
        ],
      },
    };
    const geometry = zoneOutlines([zone]).features[0]?.geometry as GeoJSON.LineString;
    expect(geometry.coordinates).toEqual([
      [179, 10],
      [181, 10],
    ]);
    expect(zoneSeats(zone)).toEqual([
      [179, 10],
      [181, 10],
    ]);
  });

  test('keeps a circle straddling the antimeridian in one short span', () => {
    const zone: Zone = {
      ...byKind('circle'),
      id: 'crossing-circle',
      shape: { kind: 'circle', lat: 0, lon: 179.99, radiusM: 5000 },
    };
    const geometry = zoneOutlines([zone]).features[0]?.geometry as GeoJSON.MultiPolygon;
    const ring = geometry.coordinates[0]?.[0] as [number, number][];
    const lons = ring.map(([lon]) => lon);
    const span = Math.max(...lons) - Math.min(...lons);
    expect(span).toBeGreaterThan(0);
    expect(span).toBeLessThan(0.2);
    for (let i = 1; i < ring.length; i++) {
      const previous = ring[i - 1] as [number, number];
      const current = ring[i] as [number, number];
      expect(Math.abs(current[0] - previous[0])).toBeLessThan(0.2);
    }
    const seats = zoneSeats(zone).map(([lon]) => lon);
    expect(Math.max(...seats) - Math.min(...seats)).toBeLessThan(0.2);
  });
});

describe('zone membership and filtering', () => {
  const unitGroups: UnitGroup[] = [
    { id: 'ug-vans', name: 'Vans', unitIds: ['u1'], createdAt: '2026-12-25T00:00:00.000Z' },
    { id: 'ug-trucks', name: 'Trucks', unitIds: ['u2'], createdAt: '2026-12-25T00:00:00.000Z' },
  ];
  const zoneGroups: ZoneGroup[] = [
    {
      id: 'fixture-zg-deliveries',
      name: 'Deliveries',
      zoneIds: ['fixture-yard', 'fixture-port'],
      createdAt: '2026-12-25T00:00:00.000Z',
    },
    {
      id: 'fixture-zg-night',
      name: 'Night shifts',
      zoneIds: ['fixture-road'],
      createdAt: '2026-12-25T00:00:00.000Z',
    },
  ];

  test('an empty unit group list applies to every unit and named groups resolve by name', () => {
    expect(zoneUnitApplications({ unitGroups: [] }, unitGroups)).toEqual([...UNITS_EVERY]);
    expect(UNITS_EVERY).toEqual(['Every unit']);
    expect(zoneUnitApplications({ unitGroups: ['ug-trucks', 'ug-vans'] }, unitGroups)).toEqual([
      'Trucks',
      'Vans',
    ]);
    expect(zoneUnitApplications({ unitGroups: ['ug-gone'] }, unitGroups)).toEqual([
      'Unknown unit group ug-gone',
    ]);
  });

  test('zone groups come from the zone ids and from each group member list', () => {
    const yard = byKind('circle');
    const road = byKind('line');
    expect(zoneGroupMemberships(yard, zoneGroups)).toEqual(['Deliveries']);
    expect(zoneGroupMemberships(road, zoneGroups)).toEqual(['Night shifts']);
    expect(
      zoneGroupMemberships({ id: 'new-zone', zoneGroups: ['zg-custom', 'zg-gone'] }, zoneGroups),
    ).toEqual(['Unknown zone group zg-custom', 'Unknown zone group zg-gone']);
  });

  test('a zone group filter keeps only its member zones and null keeps every zone', () => {
    expect(zonesInGroup(fixtureZones, null).map((zone) => zone.id)).toEqual(
      fixtureZones.map((zone) => zone.id),
    );
    expect(zonesInGroup(fixtureZones, 'fixture-zg-deliveries').map((zone) => zone.id)).toEqual([
      'fixture-yard',
      'fixture-port',
    ]);
    expect(zonesInGroup(fixtureZones, 'missing')).toEqual([]);
    const road = byKind('line');
    const groupOnly: ZoneGroup = {
      id: 'group-only',
      name: 'Group only',
      zoneIds: [road.id],
      createdAt: '2026-12-25T00:00:00.000Z',
    };
    expect(
      zonesInGroup([{ ...road, zoneGroups: [] }], 'group-only', [groupOnly]).map((zone) => zone.id),
    ).toEqual([road.id]);
  });
});

describe('visits', () => {
  const open: ZoneVisit = {
    unitId: 'u1',
    unitName: 'Van 1',
    zoneId: 'z1',
    zoneName: 'Yard',
    enteredAt: '2026-12-25T05:30:00.000Z',
    leftAt: null,
    dwellS: 1800,
  };
  const closed: ZoneVisit = {
    ...open,
    leftAt: '2026-12-25T06:45:00.000Z',
    dwellS: 2700,
  };

  test('a closed visit measures enteredAt to leftAt and a null leftAt stays inside to now', () => {
    const now = Date.parse('2026-12-25T06:00:00.000Z');
    expect(visitIsOpen(open)).toBe(true);
    expect(visitIsOpen(closed)).toBe(false);
    expect(visitDurationMs(open, now)).toBe(30 * 60_000);
    expect(visitDurationMs(closed, now)).toBe(75 * 60_000);
    expect(visitDurationMs(open, Date.parse('2026-12-25T05:00:00.000Z'))).toBe(0);
    expect(visitDurationMs({ ...open, enteredAt: 'not-a-date' }, now)).toBe(0);
  });

  test('fixture visits include one still inside and one closed while explaining overlap', () => {
    const visits = fixtureAnswer<{ visits: ZoneVisit[]; total: number }>(
      '/v1/zones/fixture-yard/visits',
    );
    expect(visits.total).toBe(2);
    expect(visits.visits.some((visit) => visit.leftAt === null)).toBe(true);
    expect(visits.visits.some((visit) => visit.leftAt !== null)).toBe(true);
    expect(VISITS_OVERLAP_NOTE).toContain('overlapping');
    expect(VISITS_OVERLAP_NOTE).toContain('started earlier');
    expect(VISITS_OVERLAP_NOTE).toContain('still inside');
  });
});
