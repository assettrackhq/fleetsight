import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Me, Unit } from '@/api';

const mocks = vi.hoisted(() => ({
  useUnitGroups: vi.fn(),
}));

vi.mock('@/access', () => ({ can: () => true }));
vi.mock('@/api', async (real) => ({
  ...(await real<Record<string, unknown>>()),
  useSend: () => ({ send: vi.fn(), error: null }),
}));
vi.mock('@/domain/unitGroups', async (real) => ({
  ...(await real<Record<string, unknown>>()),
  useUnitGroups: mocks.useUnitGroups,
}));
vi.mock('@/components/domain/UnitRows', () => ({
  UnitRows: ({ groups, groupsRow }: { groups: string[]; groupsRow?: ReactNode }) =>
    createElement(
      'div',
      null,
      groupsRow ?? createElement('i', { 'data-groups': groups.join(',') }),
    ),
}));
vi.mock('./alerts', () => ({ UnitAlerts: () => null }));
vi.mock('./sensors/list', () => ({
  SensorsSection: ({ children }: { children: unknown }) => children,
}));

const { UnitSettings } = await import('./UnitSettings');

const unit = { id: 'u1', name: 'Van' } as Unit;
const me = { role: 'owner' } as Me;
const html = () =>
  renderToStaticMarkup(createElement(UnitSettings, { unit, me, onSaved: () => {} }));
const groups = [{ id: 'g1', name: 'Depot', unitIds: ['u1'], createdAt: '' }];

beforeEach(() => {
  mocks.useUnitGroups.mockReset();
});

describe('UnitSettings groups row', () => {
  it('shows an error and retry when the groups fail to load', () => {
    mocks.useUnitGroups.mockReturnValue({
      groups: null,
      error: 'Groups failed',
      reload: vi.fn(),
    });
    const shown = html();
    expect(shown).toContain('Groups failed');
    expect(shown).toContain('Try again');
    expect(shown).not.toContain('data-groups');
  });

  it('shows a skeleton instead of None while groups load', () => {
    mocks.useUnitGroups.mockReturnValue({ groups: null, error: null, reload: vi.fn() });
    const shown = html();
    expect(shown).toContain('skeleton');
    expect(shown).not.toContain('data-groups');
  });

  it('passes the unit groups once loaded', () => {
    mocks.useUnitGroups.mockReturnValue({ groups, error: null, reload: vi.fn() });
    expect(html()).toContain('data-groups="Depot"');
  });
});
