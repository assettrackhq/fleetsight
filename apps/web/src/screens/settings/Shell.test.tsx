import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { me } from '@/mock/fixtures/people';
import { SettingsRoutes } from './index';

const html = (path: string) =>
  renderToStaticMarkup(
    <MemoryRouter initialEntries={[path]}>
      <SettingsRoutes me={me} problem={null} refresh={() => {}} />
    </MemoryRouter>,
  );

afterEach(() => {
  vi.unstubAllGlobals();
});

const stubPhone = () =>
  vi.stubGlobal('window', {
    matchMedia: () => ({
      matches: true,
      addEventListener() {},
      removeEventListener() {},
    }),
  });

describe('SettingsRoutes on a phone', () => {
  it('shows the section list and no section on a bare /settings address', () => {
    stubPhone();
    const out = html('/settings');
    expect(out).toContain('Search settings');
    expect(out).toContain('Account');
    expect(out).toContain('General');
    expect(out).not.toContain('data-sheet');
  });

  it('marks no row as selected on a bare /settings address', () => {
    stubPhone();
    expect(html('/settings')).not.toContain('aria-current');
  });
});
