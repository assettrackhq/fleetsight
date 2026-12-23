import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { ApiKey, Me } from '@/api';

// useLoad reads an external store with no server snapshot, so a static render cannot run it.
const load = vi.hoisted(() => ({ error: null as string | null }));
vi.mock('@/api', async (original) => ({
  ...(await original<typeof import('@/api')>()),
  useLoad: () => ({ data: undefined, error: load.error, loading: false, reload: () => {} }),
}));

import { KeyRows, KeysSection } from './keys';

const key = {
  id: 'k1',
  name: 'Ops script',
  createdAt: '2026-12-01T10:00:00Z',
  lastUsedAt: null,
  expiresAt: null as string | null,
  ranges: [] as string[],
  countries: [] as string[],
};

it('says there are no keys', () => {
  expect(
    renderToStaticMarkup(<KeyRows keys={[]} onRestrict={() => {}} onRevoke={() => {}} />),
  ).toContain('No API keys');
});

it('does not say there are no keys while they load', () => {
  const html = renderToStaticMarkup(
    <KeyRows keys={[]} loading onRestrict={() => {}} onRevoke={() => {}} />,
  );
  expect(html).not.toContain('No API keys');
});

it('says how a restricted key is restricted, and nothing for a free one', () => {
  const html = (k: typeof key) =>
    renderToStaticMarkup(
      <KeyRows keys={[k as ApiKey]} onRestrict={() => {}} onRevoke={() => {}} />,
    );
  expect(html({ ...key, ranges: ['10.0.0.0/8'], countries: ['NL', 'BY'] })).toContain(
    '1 IP range, 2 countries',
  );
  expect(html(key)).not.toContain('IP range');
});

it('lists a key by name, created and last used, with its two actions and nothing else', () => {
  const html = renderToStaticMarkup(
    <KeyRows keys={[key as ApiKey]} onRestrict={() => {}} onRevoke={() => {}} />,
  );
  for (const text of ['Ops script', 'Created', 'Last used', 'Never', 'Restrictions', 'Revoke'])
    expect(html).toContain(text);
  for (const text of ['Expires', 'Role', 'Permissions']) expect(html).not.toContain(text);
});

it('offers no restrictions on an expired key, which can still be revoked', () => {
  const html = (expiresAt: string) =>
    renderToStaticMarkup(
      <KeyRows
        keys={[{ ...key, expiresAt } as ApiKey]}
        onRestrict={() => {}}
        onRevoke={() => {}}
      />,
    );
  expect(html('2020-01-01T00:00:00Z')).not.toContain('Restrictions');
  expect(html('2020-01-01T00:00:00Z')).toContain('Revoke');
  expect(html('2999-01-01T00:00:00Z')).toContain('Restrictions');
});

it('offers to create a key and shows the MCP endpoint', () => {
  const html = renderToStaticMarkup(<KeysSection me={{ id: 'u1' } as Me} refresh={() => {}} />);
  expect(html).toContain('Create API key');
  expect(html).toContain('MCP endpoint');
});

it('does not say there are no keys when the list could not be read', () => {
  load.error = 'The server did not answer';
  const html = renderToStaticMarkup(<KeysSection me={{ id: 'u1' } as Me} refresh={() => {}} />);
  load.error = null;
  expect(html).toContain('The server did not answer');
  expect(html).not.toContain('No API keys');
});
