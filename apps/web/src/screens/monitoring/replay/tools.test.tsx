import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  useUnitGroups: vi.fn(),
  unitsField: undefined as Record<string, unknown> | undefined,
}));

vi.mock('@/domain/unitGroups', async (original) => ({
  ...(await original<typeof import('@/domain/unitGroups')>()),
  useUnitGroups: mocks.useUnitGroups,
}));
vi.mock('@/components/domain/UnitsField', () => ({
  UnitsField: (props: Record<string, unknown>) => {
    mocks.unitsField = props;
    return createElement('span', { 'data-units-field': '' });
  },
}));

import type { Unit } from '@/api';
import { ReplayUnits } from './tools';

const units = [{ id: 'u1', name: 'Van 1', plate: 'PL 1', model: 'Transit' }] as unknown as Unit[];

beforeEach(() => {
  mocks.useUnitGroups.mockReset();
  mocks.unitsField = undefined;
});

describe('ReplayUnits', () => {
  it('hands the groups failure and its reload to the units picker', () => {
    const reload = vi.fn();
    mocks.useUnitGroups.mockReturnValue({ groups: null, error: 'groups failed', reload });
    renderToStaticMarkup(createElement(ReplayUnits, { units, unitIds: [], onChange: () => {} }));
    expect(mocks.unitsField?.groups).toEqual([]);
    expect(mocks.unitsField?.groupsError).toBe('groups failed');
    expect(mocks.unitsField?.onRetryGroups).toBe(reload);
    expect(mocks.unitsField?.pickGroups).toBe(false);
  });

  it('passes the loaded groups and reports only the picked units', () => {
    const groups = [{ id: 'g1', name: 'Depot', unitIds: ['u1'] }];
    mocks.useUnitGroups.mockReturnValue({ groups, error: null, reload: vi.fn() });
    const onChange = vi.fn();
    renderToStaticMarkup(createElement(ReplayUnits, { units, unitIds: [], onChange }));
    expect(mocks.unitsField?.groups).toEqual(groups);
    expect(mocks.unitsField?.groupsError).toBeNull();
    const picker = mocks.unitsField as {
      onChange: (next: { unitIds: string[]; groupIds: string[] }) => void;
    };
    picker.onChange({ unitIds: ['u1'], groupIds: [] });
    expect(onChange).toHaveBeenCalledWith(['u1']);
  });
});
