import { createElement, type ReactNode } from 'react';
import { act, create } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { UnitGroups, Units } from '@/api/schema';
import { PullFilterFields } from './PullFilterFields';
import type { PullRequestFilters } from './pulls';

vi.hoisted(() => Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }));
const rows = vi.hoisted(
  () => [] as { title: string; subtitle?: string; icon?: string; onPress?: () => void }[],
);
vi.mock('@/ui', () => ({
  Group: ({ children }: { children: ReactNode }) => createElement('group', null, children),
  ListRow: (props: { title: string; subtitle?: string; icon?: string; onPress?: () => void }) => {
    rows.push(props);
    return createElement('row', null, props.title);
  },
}));

const units = {
  vehicles: [
    { id: 'unit-1', name: 'Van One', plate: 'VAN 1' },
    { id: 'unit-2', name: 'Van Two', plate: 'VAN 2' },
  ],
} as Units;
const groups = { groups: [{ id: 'group-1', name: 'Operations' }] } as UnitGroups;
const change = vi.fn();
const initial: PullRequestFilters = { units: ['unit-2'], groups: [] };

async function show(filters = initial) {
  rows.length = 0;
  let screen: ReturnType<typeof create>;
  await act(async () => {
    screen = create(
      <PullFilterFields filters={filters} change={change} units={units} groups={groups} />,
    );
  });
  return screen!;
}

beforeEach(() => {
  rows.length = 0;
  vi.clearAllMocks();
});

describe('SD pull unit and group controls', () => {
  it('joins a unit with the existing selection and leaves groups unchanged', async () => {
    await show();
    await act(async () => rows.find((row) => row.title === 'Van One')?.onPress?.());
    expect(change).toHaveBeenCalledWith({ units: ['unit-2', 'unit-1'], groups: [] });
    expect(rows.find((row) => row.title === 'Van Two')?.icon).toBe('checkmark.circle.fill');
  });

  it('removes a chosen group and preserves selected units', async () => {
    await show({ units: ['unit-2'], groups: ['group-1'] });
    await act(async () => rows.find((row) => row.title === 'Operations')?.onPress?.());
    expect(change).toHaveBeenCalledWith({ units: ['unit-2'], groups: [] });
  });

  it('keeps unknown selections out of displayed capabilities but preserves them on other edits', async () => {
    await show({ units: ['unit-old'], groups: [] });
    expect(rows.some((row) => row.title === 'unit-old')).toBe(false);
    await act(async () => rows.find((row) => row.title === 'Operations')?.onPress?.());
    expect(change).toHaveBeenCalledWith({ units: ['unit-old'], groups: ['group-1'] });
  });
});
