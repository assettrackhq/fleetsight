import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import type { AuditPage } from '@/api';
import { WhoLooked } from './WhoLooked';

describe('WhoLooked', () => {
  it('keeps the look action filter on the link to the full audit', () => {
    const page = {
      entries: [{ id: 'e1', at: '2026-01-01T00:00:00.000Z', actor: 'Ada', action: 'media.view' }],
      total: 40,
    } as AuditPage;
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <WhoLooked page={page} targets={['m1', 'm2']} />
      </MemoryRouter>,
    );
    const href = html.match(/href="([^"]*)"/)?.[1]?.replaceAll('&amp;', '&');
    expect(href).toBe(
      '/settings/audit?target=m1%2Cm2&action=media.view%2Cmedia.download%2Cmedia.package%2Ccard.open%2Cdrivers.open%2Cagent.',
    );
  });
});
