// A zone trigger as the engine's calculator, the zones it reads, and the zone a transition names.
import type { AlertCondition, AlertFilter } from '@fleetsight-core/contract';
import { resolveProfile } from 'fleet-telematics-engine';
import { expect, it } from 'vitest';
import type { AlertRow, ZoneRow } from '../../db/schema.js';
import { alertCalculator } from './alerts.js';
import { partitionOf, placeIds, withAlertZones } from './alertZones.js';
import { CALCULATORS_LAYER } from './calculators.js';

const row = (
  trigger: AlertCondition,
  filters: AlertFilter[] = [],
): Pick<AlertRow, 'name' | 'level' | 'trigger' | 'timing' | 'filters'> => ({
  name: 'Zone',
  level: 'high',
  trigger,
  timing: { forAtLeastS: 600, ignoreUnderS: 30, cooldownMin: 0, capPerDay: null },
  filters,
});
const members = new Map([['g', ['a', 'b']]]);
const same = { kind: 'zone' as const, zoneIds: ['a'], groupIds: ['g'] };

const circle = (id: string) =>
  ({
    id,
    kind: 'circle',
    geometry: null,
    centerLat: 59,
    centerLon: 18,
    radiusM: 200,
  }) as ZoneRow;

it('reads the partition out of a transition id as the engine writes it', () => {
  const t = {
    type: 'alert-abc:start',
    vehicleId: 'unit1',
    id: 'alert-abc:start:unit1:3f0c1d2e-0000-4000-8000-000000000001:2026-05-04T08:00:00.000Z',
  };
  expect(partitionOf(t)).toBe('3f0c1d2e-0000-4000-8000-000000000001');
  expect(partitionOf({ ...t, id: 'alert-abc:start:unit1::2026-05-04T08:00:00.000Z' })).toBe('');
  expect(partitionOf({ ...t, id: 'alert-abc:start:unit1:a:b:2026-05-04T08:00:00.000Z' })).toBe(
    'a:b',
  );
});

it('expands groups to their zones, once each', () => {
  expect(placeIds({ zoneIds: ['a'], groupIds: ['g'] }, new Map([['g', ['a', 'b']]]))).toEqual([
    'a',
    'b',
  ]);
});

it('builds inside as one geofence partition per zone and outside as one selector over all', () => {
  const inside = alertCalculator(row({ ...same, inside: true }), 'alert-x', {}, 'UTC', members);
  expect(inside?.partitionBy).toEqual({ type: 'geofence' });
  expect(inside?.selectors).toEqual([{ type: 'geofence', geofences: [], inside: true }]);
  const outside = alertCalculator(row({ ...same, inside: false }), 'alert-x', {}, 'UTC', members);
  expect(outside?.partitionBy).toBeNull();
  expect(outside?.selectors).toEqual([{ type: 'geofence', geofences: ['a', 'b'], inside: false }]);
  expect(outside?.behavior.minActiveS).toBe(601);
  expect(outside?.behavior.maxInactiveS).toBe(30);
  for (const made of [inside, outside])
    expect(() =>
      resolveProfile('calculators', [
        CALCULATORS_LAYER,
        { scope: 'VEHICLE', id: 'alerts', config: { 'alert-x': made } },
      ]),
    ).not.toThrow();
});

it('makes nothing for a zone trigger whose zones expand to none', () => {
  expect(
    alertCalculator(
      row({ kind: 'zone', zoneIds: [], groupIds: ['empty'], inside: false }),
      'alert-x',
      {},
      'UTC',
      new Map(),
    ),
  ).toBeUndefined();
});

it('adds an alert zone to a unit the zone is not scoped to, once', () => {
  const [a, b] = [circle('a'), circle('b')];
  const out = withAlertZones(
    new Map([['unit1', [{ id: 'a' } as never]]]),
    new Map([
      ['unit1', new Set(['a', 'b'])],
      ['unit2', new Set(['b'])],
    ]),
    [a, b],
  );
  expect(out.get('unit1')?.map((g) => g.id)).toEqual(['a', 'b']);
  expect(out.get('unit2')?.map((g) => g.id)).toEqual(['b']);
});

it('adds a zone filter to a state trigger as one more geofence selector', () => {
  const made = alertCalculator(
    row({ kind: 'speed', test: 'above', above: 90 }, [
      { kind: 'zone', zoneIds: ['a'], groupIds: [], inside: false },
    ]),
    'alert-x',
    {},
    'UTC',
    new Map(),
  );
  expect(made?.selectors).toContainEqual({ type: 'geofence', geofences: ['a'], inside: false });
});
