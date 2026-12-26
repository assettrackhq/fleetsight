import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import type { UnitGroup } from '@/api';

const got = vi.hoisted(() => ({
  items: [] as { label: string; onSelect: () => void }[],
  checks: [] as { label: string; checked: boolean; onChange: (on: boolean) => void }[],
}));

vi.mock('@/components/ui/menu', () => ({
  MoreMenu: (props: {
    items: { label: string; onSelect: () => void }[];
    checks?: { label: string; checked: boolean; onChange: (on: boolean) => void }[];
  }) => {
    got.items = props.items;
    got.checks = props.checks ?? [];
    return null;
  },
}));

import { ListMenu } from './ListMenu';

const at = '2026-01-01T00:00:00.000Z';
const groups: UnitGroup[] = [
  { id: 'g1', name: 'Depot', unitIds: ['v1'], createdAt: at },
  { id: 'g2', name: 'Vans', unitIds: ['v1', 'v2'], createdAt: at },
];

beforeEach(() => {
  got.items = [];
  got.checks = [];
});

it('offers all units and the groups, and hides the grouping switch without any group', () => {
  renderToStaticMarkup(
    <ListMenu groups={[]} group={null} onGroup={() => {}} grouped={false} onGrouped={() => {}} />,
  );
  expect(got.items.map((item) => item.label)).toEqual(['All units']);
  expect(got.checks).toEqual([]);
});

it('marks the chosen group, toggles grouping and passes the choice back', () => {
  const chosen: (string | null | boolean)[] = [];
  renderToStaticMarkup(
    <ListMenu
      groups={groups}
      group="g2"
      onGroup={(id) => chosen.push(id)}
      grouped={true}
      onGrouped={(on) => chosen.push(on)}
    />,
  );
  expect(got.items.map((item) => item.label)).toEqual(['All units', 'Depot', 'Vans']);
  expect(got.checks).toHaveLength(1);
  expect(got.checks[0]).toMatchObject({ label: 'Group the list', checked: true });

  got.items[0]!.onSelect();
  got.items[2]!.onSelect();
  got.checks[0]!.onChange(false);
  expect(chosen).toEqual([null, 'g2', false]);
});
