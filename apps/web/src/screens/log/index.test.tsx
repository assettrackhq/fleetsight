import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { me } from '@/mock/fixtures/people';
import { LogRoutes } from '.';

// A server render runs no effects, so the redirect is read off what Navigate was handed.
vi.mock('react-router-dom', async (actual) => ({
  ...(await actual<typeof import('react-router-dom')>()),
  Navigate: ({ to }: { to: string | { pathname: string; search: string } }) => (
    <output>{typeof to === 'string' ? to : `${to.pathname}${to.search}`}</output>
  ),
}));

const opening = (who = me) =>
  renderToStaticMarkup(
    <MemoryRouter initialEntries={['/log']}>
      <Routes>
        <Route path="/log/*" element={<LogRoutes me={who} />} />
      </Routes>
    </MemoryRouter>,
  ).match(/<output>([^<]*)<\/output>/)?.[1];

describe('LogRoutes', () => {
  it('opens on the audit for someone who may read it', () => {
    expect(opening()).toBe('/log/audit');
  });

  it('opens on the first page a role without audit.read may open', () => {
    expect(opening({ ...me, role: 'viewer' })).toBe('/log/alerts');
  });
});
