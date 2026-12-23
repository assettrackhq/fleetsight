import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { UnitPicker } from './UnitPicker';
import { addUnits, GROUP, shownUnits, togglePick } from './unitPick';

const units = Array.from({ length: 40 }, (_, i) => ({
  id: `u${i}`,
  name: `Unit ${i}`,
  plate: `PL ${1000 + i}`,
  model: i < 30 ? 'Transit' : 'Daily',
}));
const groups = [{ id: 'g1', name: 'Night shift', unitIds: ['u0', 'u35'] }];
const nothing = { unitIds: [], groupIds: [] };
const all = { query: '', model: '', groupId: '' };
const ids = (list: { id: string }[]) => list.map((u) => u.id);

describe('a unit pick', () => {
  it('searches by name and by plate', () => {
    expect(ids(shownUnits(units, groups, { ...all, query: ' unit 17 ' }))).toEqual(['u17']);
    expect(ids(shownUnits(units, groups, { ...all, query: 'pl 1016' }))).toEqual(['u16']);
  });

  it('filters by model and by group together', () => {
    expect(ids(shownUnits(units, groups, { ...all, groupId: 'g1' }))).toEqual(['u0', 'u35']);
    expect(ids(shownUnits(units, groups, { ...all, groupId: 'g1', model: 'Daily' }))).toEqual([
      'u35',
    ]);
  });

  it('adds every unit of a model at once and keeps earlier picks, in fleet order', () => {
    const listed = shownUnits(units, groups, { ...all, model: 'Transit' });
    const next = addUnits(units, { unitIds: ['u39'], groupIds: ['g1'] }, listed);
    expect(next.unitIds).toEqual([...ids(units.slice(0, 30)), 'u39']);
    expect(next.groupIds).toEqual(['g1']);
  });

  it('mixes groups and units and unticks either', () => {
    let pick = togglePick(units, groups, nothing, `${GROUP}g1`);
    pick = togglePick(units, groups, pick, 'u5');
    pick = togglePick(units, groups, pick, 'u1');
    expect(pick).toEqual({ unitIds: ['u1', 'u5'], groupIds: ['g1'] });
    expect(togglePick(units, groups, pick, `${GROUP}g1`).groupIds).toEqual([]);
    expect(togglePick(units, groups, pick, 'u5').unitIds).toEqual(['u1']);
  });

  it('shows the picks as removable chips with the number of units they cover', () => {
    const html = renderToStaticMarkup(
      <UnitPicker
        units={units}
        groups={groups}
        value={{ unitIds: ['u1', 'u35'], groupIds: ['g1'] }}
        onChange={() => {}}
      />,
    );
    expect(html).toContain('3 units selected');
    expect(html).toContain('aria-label="Remove Night shift"');
    expect(html).toContain('aria-label="Remove Unit 35"');
  });

  it('says when groups failed to load, offers a retry and still lists the units', () => {
    const html = renderToStaticMarkup(
      <UnitPicker
        units={units}
        groups={[]}
        groupsError="Unit groups request failed"
        onRetryGroups={() => {}}
        value={nothing}
        onChange={() => {}}
      />,
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain('Unit groups could not be loaded.');
    expect(html).toContain('Try again');
    expect(html).toContain('Unit 0');
  });

  it('keeps the failure line without a retry when none is given, and silent without a failure', () => {
    const failed = renderToStaticMarkup(
      <UnitPicker units={units} groupsError="failed" value={nothing} onChange={() => {}} />,
    );
    expect(failed).toContain('Unit groups could not be loaded.');
    expect(failed).not.toContain('Try again');
    const fine = renderToStaticMarkup(
      <UnitPicker units={units} value={nothing} onChange={() => {}} />,
    );
    expect(fine).not.toContain('Unit groups could not be loaded.');
  });
});
