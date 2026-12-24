import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { me } from '@/mock/fixtures/people';
import { SettingsRoutes } from './index';

vi.mock('react-router-dom', async (actual) => {
  const real = await actual<typeof import('react-router-dom')>();
  function ShownNavigate({
    to,
    replace,
    state,
  }: {
    to: Parameters<typeof real.useResolvedPath>[0];
    replace?: boolean;
    state?: unknown;
  }) {
    const path = real.useResolvedPath(to);
    return (
      <>
        <output data-replace={String(!!replace)}>
          {path.pathname}
          {path.search}
          {path.hash}
        </output>
        <p>{JSON.stringify(state ?? null)}</p>
      </>
    );
  }
  return { ...real, Navigate: ShownNavigate };
});

const at = (pathname: string, state?: unknown, search = '') =>
  renderToStaticMarkup(
    <MemoryRouter initialEntries={[{ pathname, search, hash: '', state }]}>
      <Routes>
        <Route
          path="/settings/*"
          element={<SettingsRoutes me={me} problem={null} refresh={() => {}} />}
        />
      </Routes>
    </MemoryRouter>,
  );

describe('SettingsRoutes redirects', () => {
  it('opens an unknown address on Account, not under the unknown path', () => {
    const background = { pathname: '/events', search: '', hash: '', state: null };
    const out = at('/settings/nowhere', { backgroundLocation: background });
    expect(out).toContain('>/settings/account</output>');
    expect(out).not.toContain('/settings/nowhere/account');
    expect(out).toContain('data-replace="true"');
    expect(out.replaceAll('&quot;', '"')).toContain('"backgroundLocation":{"pathname":"/events"');
  });

  it('sends the removed Email address to Account like an unknown settings path', () => {
    const background = { pathname: '/events', search: '', hash: '', state: null };
    const out = at('/settings/email', { backgroundLocation: background });
    expect(out).toContain('>/settings/account</output>');
    expect(out).not.toContain('/settings/email');
  });

  it('opens the bare Settings address on absolute Account and keeps its state', () => {
    const background = { pathname: '/log/audit', search: '', hash: '', state: null };
    const out = at('/settings', { backgroundLocation: background });
    expect(out).toContain('>/settings/account</output>');
    expect(out.replaceAll('&quot;', '"')).toContain(
      '"backgroundLocation":{"pathname":"/log/audit"',
    );
  });

  it('sends the alert letter link of before the Log section to the alert log', () => {
    const out = at('/settings/alerts/firings', undefined, '?id=f1');
    expect(out).toContain('>/log/alerts?id=f1</output>');
    expect(out).toContain('data-replace="true"');
  });
});
