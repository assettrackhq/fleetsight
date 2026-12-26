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

import type { Me, Unit } from '@/api';
import { unit } from '@/mock/fixtures/units';
import { ReplayUnits, UnitActs } from './tools';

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

describe('UnitActs', () => {
  const acts = (one: Unit, props: { online: boolean; channelOn: boolean }) =>
    renderToStaticMarkup(
      createElement(UnitActs, {
        me: { role: 'owner' } as Me,
        unit: one,
        watching: false,
        onPhoto: () => {},
        onWatch: () => {},
        onFootage: () => {},
        ...props,
      }),
    );
  const off = (html: string) => html.match(/disabled=""/g)?.length ?? 0;

  it('offers nothing of a unit without a camera', () => {
    const tracker = unit('v3', 'Tracker 3', 'AB 3', 'moving', {
      cameraChannels: null,
      channels: [],
    });
    expect(acts(tracker, { online: true, channelOn: false })).toBe('');
  });

  it('keeps the acts of a unit with a camera, off while they cannot be done', () => {
    const camera = unit('v1', 'Van 1', 'AB 1', 'moving', {});
    const offline = acts(camera, { online: false, channelOn: true });
    expect(offline).toContain('Request footage');
    expect(off(acts(camera, { online: true, channelOn: true }))).toBe(0);
    expect(off(offline)).toBe(2);
    expect(off(acts(camera, { online: true, channelOn: false }))).toBe(3);
  });
});
