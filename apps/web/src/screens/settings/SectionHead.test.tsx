import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SectionHead } from './SectionHead';

const html = (path: string, actions?: string) =>
  renderToStaticMarkup(
    <MemoryRouter initialEntries={[path]}>
      <SectionHead actions={actions} />
    </MemoryRouter>,
  );

const stubPhone = (matches: boolean) =>
  vi.stubGlobal('window', {
    matchMedia: () => ({
      matches,
      addEventListener() {},
      removeEventListener() {},
    }),
  });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('SectionHead', () => {
  it('draws no section title on a desktop without actions', () => {
    for (const path of ['/settings/account', '/settings/general', '/settings/templates/alerts'])
      expect(html(path)).toBe('');
  });

  it('puts the section actions on the right, only when it has some', () => {
    expect(html('/settings/users', 'Invite someone')).toContain('Invite someone');
    expect(html('/settings/users', 'Invite someone')).toContain('ml-auto');
    expect(html('/settings/users', 'Invite someone')).not.toContain('<h2');
    expect(html('/settings/users')).not.toContain('ml-auto');
  });

  it('keeps the back row and section name on a phone', () => {
    stubPhone(true);
    const out = html('/settings/general');
    expect(out).toContain('General');
    expect(out).toContain('aria-label="Back"');
  });
});
