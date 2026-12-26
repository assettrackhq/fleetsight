import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Unit, UnitGroup } from '@/api';
import { unit } from '@/mock/fixtures/units';
import { GroupSection } from './GroupSection';
import { groupSections, unitsInGroup, useGroupedList } from './groups';
import { Worklist } from './Worklist';

const at = '2026-01-01T00:00:00.000Z';
const groups: UnitGroup[] = [
  { id: 'g1', name: 'Depot', unitIds: ['v1', 'v2'], createdAt: at },
  { id: 'g2', name: 'Vans', unitIds: ['v1', 'v3'], createdAt: at },
  { id: 'g3', name: 'Empty', unitIds: [], createdAt: at },
];
const fleet: Unit[] = [
  unit('v1', 'Van 1', 'AB 1', 'moving', { openEvents: 2 }),
  unit('v2', 'Van 2', 'AB 2', 'moving', { openEvents: 1 }),
  unit('v3', 'Van 3', 'AB 3', 'stopped', { openEvents: 0 }),
  unit('v4', 'Van 4', 'AB 4', 'idle', { openEvents: 4 }),
];

describe('unitsInGroup', () => {
  it('narrows to the members of the chosen group, and to none when the group is empty', () => {
    expect(unitsInGroup(fleet, groups, 'g1').map((unit) => unit.id)).toEqual(['v1', 'v2']);
    expect(unitsInGroup(fleet, groups, 'g2').map((unit) => unit.id)).toEqual(['v1', 'v3']);
    expect(unitsInGroup(fleet, groups, 'g3')).toEqual([]);
  });

  it('leaves every unit when all units or a group that is gone is chosen', () => {
    expect(unitsInGroup(fleet, groups, null)).toEqual(fleet);
    expect(unitsInGroup(fleet, groups, 'cameras')).toEqual(fleet);
    expect(unitsInGroup(fleet, null, 'g1')).toEqual(fleet);
  });
});

describe('groupSections', () => {
  it('repeats a unit under each group it is in, keeps an empty group as a 0-unit section and puts ungrouped last', () => {
    const sections = groupSections(fleet, groups);
    expect(sections.map((section) => section.group?.name ?? null)).toEqual([
      'Depot',
      'Vans',
      'Empty',
      null,
    ]);
    expect(sections.map((section) => section.units.map((unit) => unit.id))).toEqual([
      ['v1', 'v2'],
      ['v1', 'v3'],
      [],
      ['v4'],
    ]);
    expect(groupSections(fleet, [])).toEqual([{ key: '', group: null, units: fleet }]);
  });
});

function GroupedProbe() {
  const [on] = useGroupedList();
  return <>{on ? 'on' : 'off'}</>;
}

afterEach(() => vi.unstubAllGlobals());

it('starts with grouping on and follows what this browser kept', () => {
  expect(renderToStaticMarkup(<GroupedProbe />)).toBe('on');
  vi.stubGlobal('localStorage', { getItem: () => '0', setItem: () => {} });
  expect(renderToStaticMarkup(<GroupedProbe />)).toBe('off');
});

it('heads a section with arrow, name, count and the blue open-task badge, hidden at zero', () => {
  const [depot, , empty, ungrouped] = groupSections(fleet, groups);
  const html = renderToStaticMarkup(
    <GroupSection section={depot!}>
      <li />
    </GroupSection>,
  );
  expect(html).toContain('<details');
  expect(html).toContain('<summary');
  const summary = html.match(/<summary[\s\S]*?<\/summary>/)?.[0] ?? '';
  const arrow = summary.indexOf('<svg');
  const name = summary.indexOf('Depot');
  const count = summary.indexOf('2 units');
  const tasks = summary.indexOf('aria-label="3 open tasks"');
  expect(arrow).toBeGreaterThanOrEqual(0);
  expect(arrow).toBeLessThan(name);
  expect(name).toBeLessThan(count);
  expect(count).toBeLessThan(tasks);
  expect(summary).toContain('title="Depot"');
  expect(summary).toContain('text-accent');

  const quiet = groupSections(
    [fleet[2]!],
    [{ id: 'q', name: 'Quiet', unitIds: ['v3'], createdAt: at }],
  )[0]!;
  expect(
    renderToStaticMarkup(
      <GroupSection section={quiet}>
        <li />
      </GroupSection>,
    ),
  ).not.toContain('open task');
  const emptyHtml = renderToStaticMarkup(
    <GroupSection section={empty!}>
      <li />
    </GroupSection>,
  );
  expect(emptyHtml).toContain('Empty');
  expect(emptyHtml).toContain('0 units');
  expect(emptyHtml).not.toContain('open task');
  expect(emptyHtml).not.toContain('text-accent');
  expect(
    renderToStaticMarkup(
      <GroupSection section={ungrouped!}>
        <li />
      </GroupSection>,
    ),
  ).toContain('Ungrouped');
});

const renderList = (over: Partial<Parameters<typeof Worklist>[0]> = {}) =>
  renderToStaticMarkup(
    <MemoryRouter>
      <Worklist units={fleet} chosen={null} onPick={() => {}} {...over} />
    </MemoryRouter>,
  );

it('shows a grouped list with repeated units under each group, and a flat list when off or no groups', () => {
  const grouped = renderList({ groups, grouped: true });
  expect(grouped.match(/>Van 1</g)).toHaveLength(2);
  expect(grouped.match(/<details/g)).toHaveLength(4);
  expect(grouped.indexOf('Depot')).toBeLessThan(grouped.indexOf('Vans'));
  expect(grouped.indexOf('Vans')).toBeLessThan(grouped.indexOf('Empty'));
  expect(grouped.indexOf('Empty')).toBeLessThan(grouped.indexOf('Ungrouped'));
  expect(grouped).toContain('0 units');
  expect(grouped.lastIndexOf('>Van 4<')).toBeGreaterThan(grouped.indexOf('Ungrouped'));

  for (const flat of [
    renderList({ groups, grouped: false }),
    renderList({ groups: [], grouped: true }),
    renderList(),
  ]) {
    expect(flat).not.toContain('<details');
    expect(flat.match(/>Van 1</g)).toHaveLength(1);
    expect(flat).toContain('Van 4');
  }
});

it('keeps a named 0-unit section for a selected empty group and for an empty fleet, but not for flat lists', () => {
  const selected = renderList({ groups, grouped: true, group: 'g3' });
  expect(selected).toContain('<details');
  expect(selected).toContain('Empty');
  expect(selected).toContain('0 units');
  expect(selected).not.toContain('Ungrouped');
  expect(selected).not.toContain('No units yet');
  expect(selected).not.toContain('Nothing matches');
  expect(selected).not.toContain('open task');
  expect(selected).not.toContain('text-accent');

  const noFleet = renderList({ units: [], groups, grouped: true });
  expect(noFleet.match(/<details/g)).toHaveLength(3);
  expect(noFleet.indexOf('Depot')).toBeLessThan(noFleet.indexOf('Vans'));
  expect(noFleet.indexOf('Vans')).toBeLessThan(noFleet.indexOf('Empty'));
  expect(noFleet.match(/0 units/g)).toHaveLength(3);
  expect(noFleet).not.toContain('No units yet');
  expect(noFleet).not.toContain('Nothing matches');
  expect(noFleet).not.toContain('open task');

  const flat = renderList({ groups, grouped: false, group: 'g3' });
  expect(flat).not.toContain('<details');
  expect(flat).toContain('Nothing matches');
  const flatNoFleet = renderList({ units: [], groups, grouped: false });
  expect(flatNoFleet).not.toContain('<details');
  expect(flatNoFleet).toContain('No units yet');
  const noGroups = renderList({ units: [], groups: [], grouped: true });
  expect(noGroups).not.toContain('<details');
  expect(noGroups).toContain('No units yet');
});

it('narrows a list to the chosen group, whether grouped or flat, and ignores a group that is gone', () => {
  for (const grouped of [true, false]) {
    const html = renderList({ groups, grouped, group: 'g1' });
    expect(html).toContain('Van 1');
    expect(html).toContain('Van 2');
    expect(html).not.toContain('Van 3');
    expect(html).not.toContain('Van 4');
    expect(html.includes('<details')).toBe(grouped);
    if (grouped) expect(html).toContain('Depot');
  }
  const old = renderList({ groups, grouped: true, group: 'cameras' });
  expect(old).toContain('Van 1');
  expect(old).toContain('Van 4');
  expect(old.match(/>Van 1</g)).toHaveLength(2);
  expect(old).toContain('Ungrouped');
});
