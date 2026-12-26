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
  it('keeps the back row and section name on a phone', () => {
    stubPhone(true);
    const out = html('/settings/general');
    expect(out).toContain('General');
    expect(out).toContain('aria-label="Back"');
  });
});
