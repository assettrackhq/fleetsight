import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Me } from '@/api';

const mocks = vi.hoisted(() => ({
  useLoad: vi.fn(),
  useUnitGroups: vi.fn(),
}));

vi.mock('@/access', () => ({ can: () => true }));
vi.mock('@/api', async (real) => ({
  ...(await real<Record<string, unknown>>()),
  useLoad: mocks.useLoad,
}));
vi.mock('@/components/nav', () => ({ useGo: () => () => Promise.resolve() }));
vi.mock('@/domain/unitGroups', async (real) => ({
  ...(await real<Record<string, unknown>>()),
  useUnitGroups: mocks.useUnitGroups,
}));
vi.mock('../settings/Alerts/zone', () => ({ usePlaces: () => ({ names: new Map() }) }));

const { UnitAlerts } = await import('./alerts');

const me = { role: 'owner' } as Me;
const emptyAlerts = { alerts: [] };
const noGroups = { groups: [], error: null, reload: vi.fn() };

const html = () => renderToStaticMarkup(createElement(UnitAlerts, { unitId: 'u1', me }));

beforeEach(() => {
  mocks.useLoad.mockReset();
  mocks.useUnitGroups.mockReset();
  mocks.useLoad.mockReturnValue({ data: emptyAlerts, error: null, reload: vi.fn() });
  mocks.useUnitGroups.mockReturnValue(noGroups);
});

describe('UnitAlerts states', () => {
  it('shows the alerts error with a retry instead of hiding the card', () => {
    mocks.useLoad.mockReturnValue({
      data: null,
      error: 'Alerts failed',
      reload: vi.fn(),
    });
    const shown = html();
    expect(shown).toContain('Alerts failed');
    expect(shown).toContain('Try again');
    expect(shown).toContain('Alerts');
  });

  it('shows the groups error with a retry too', () => {
    mocks.useUnitGroups.mockReturnValue({
      groups: null,
      error: 'Groups failed',
      reload: vi.fn(),
    });
    const shown = html();
    expect(shown).toContain('Groups failed');
    expect(shown).toContain('Try again');
  });

  it('shows a skeleton while loading instead of the empty state', () => {
    mocks.useLoad.mockReturnValue({ data: null, error: null, reload: vi.fn() });
    const shown = html();
    expect(shown).toContain('skeleton');
    expect(shown).not.toContain('No alert covers this unit');
  });
});
