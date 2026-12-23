import { dashboard } from '@routly/contract';
import { describe, expect, it } from 'vitest';
import { unitsLabel } from '@/components/domain/UnitsField';
import { unitsQuery } from '@/screens/unit/general/data/model';
import { groupsOf, scopeIds } from './unitGroups';

const at = '2026-01-01T00:00:00.000Z';
const groups = [
  { id: 'g1', name: 'Depot', unitIds: ['a', 'b'], createdAt: at },
  { id: 'g2', name: 'Vans', unitIds: ['a'], createdAt: at },
  { id: 'g3', name: 'Empty', unitIds: [], createdAt: at },
];

describe('scopeIds', () => {
  it('joins the members of the groups named to the units named', () => {
    expect(scopeIds(['c'], ['g1', 'g2'], groups)).toEqual(['c', 'a', 'b']);
  });

  it('reads nothing named, or only groups that are gone, as every unit, and an empty group as none', () => {
    expect(scopeIds([], undefined, groups)).toBeNull();
    expect(scopeIds([], ['gone'], groups)).toBeNull();
    expect(scopeIds([], ['g3'], groups)).toEqual([]);
  });
});

it('names the groups a unit is in', () => {
  expect(groupsOf('a', groups).map((one) => one.name)).toEqual(['Depot', 'Vans']);
});

it('labels the units chip by the groups and units picked', () => {
  const units = [
    { id: 'a', name: 'Van 3' },
    { id: 'b', name: 'Truck 1' },
  ];
  const label = (unitIds: string[], groupIds: string[]) =>
    unitsLabel(units, groups, { unitIds, groupIds });
  expect(label([], [])).toBe('All');
  expect(label(['a'], [])).toBe('Van 3');
  expect(label(['a', 'b'], [])).toBe('2 units');
  expect(label([], ['g2'])).toBe('Vans');
  expect(label(['a', 'b'], ['g2'])).toBe('Vans + 2 units');
  expect(label(['b'], ['g1', 'g2'])).toBe('2 groups + Truck 1');
});

it('narrows a list call by units and by groups', () => {
  expect(unitsQuery({ unitIds: [] })).toBe('');
  expect(unitsQuery({ unitIds: ['a'], groupIds: ['g1', 'g2'] })).toBe('units=a&groups=g1,g2');
});

it('still reads a screen saved before groups, whose parameters name units alone', () => {
  const stored = {
    id: 'd1',
    name: 'Week',
    visibility: 'install',
    definition: { parameters: { range: '7d', unitIds: ['a'] }, cards: [] },
    version: 1,
    createdBy: null,
    createdByName: null,
    updatedAt: at,
    createdAt: at,
  };
  expect(dashboard.parse(stored).definition.parameters).toEqual({ range: '7d', unitIds: ['a'] });
});
