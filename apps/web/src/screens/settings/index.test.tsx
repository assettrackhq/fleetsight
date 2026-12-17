import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { me } from '@/mock/fixtures/people';
import { SettingsRoutes } from '.';

// A server render runs no effects, so the redirect is read off what Navigate was handed.
vi.mock('react-router-dom', async (actual) => ({
  ...(await actual<typeof import('react-router-dom')>()),
  Navigate: ({ to }: { to: string | { pathname: string; search: string } }) => (
    <output>{typeof to === 'string' ? to : `${to.pathname}${to.search}`}</output>
  ),
}));

vi.mock('@/app/extensions', () => ({
  FLEET_PAGES: [
    {
      path: 'billing',
      label: 'Billing',
      may: 'settings.write',
      screen: () => Promise.resolve({ default: () => null }),
    },
  ],
}));

const landing = (path: string, who = me) =>
  renderToStaticMarkup(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/settings/*" element={<SettingsRoutes me={who} />} />
      </Routes>
    </MemoryRouter>,
  ).match(/<output>([^<]*)<\/output>/)?.[1];

describe('SettingsRoutes', () => {
  it('sends the pages that moved to where they are now', () => {
    expect(landing('/settings/people?q=x')).toBe('/settings/users?q=x');
    expect(landing('/settings/brand')).toBe('/settings');
    expect(landing('/settings/appearance')).toBe('/account#appearance');
    expect(landing('/settings/notifications')).toBe('/account#notifications');
  });

  it('sends someone who may not open an added page back to General', () => {
    expect(landing('/settings/billing', { ...me, role: 'viewer' })).toBe('/settings');
    expect(landing('/settings/billing')).toBeUndefined();
  });

  it('sends a viewer who types the address of a page the sidebar hides back to General', () => {
    const viewer = { ...me, role: 'viewer' as const };
    for (const path of ['keys', 'audit', 'email', 'unit-views']) {
      expect(landing(`/settings/${path}`, viewer)).toBe('/settings');
    }
  });

  it('holds the gate whatever the letter case of the address, as the router matches it', () => {
    const viewer = { ...me, role: 'viewer' as const };
    for (const path of ['Keys', 'AUDIT', 'Billing', 'Unit-Views']) {
      expect(landing(`/settings/${path}`, viewer)).toBe('/settings');
    }
  });
});
