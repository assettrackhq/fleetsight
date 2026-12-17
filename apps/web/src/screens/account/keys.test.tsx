import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { ApiKey, Me } from '@/api';

vi.mock('@/app/appearance', async (original) => ({
  ...(await original<typeof import('@/app/appearance')>()),
  useAppearance: () => ({ density: 'comfortable' }),
}));
// useLoad reads an external store with no server snapshot, so a static render cannot run it.
const load = vi.hoisted(() => ({ error: null as string | null }));
vi.mock('@/api', async (original) => ({
  ...(await original<typeof import('@/api')>()),
  useLoad: () => ({ data: undefined, error: load.error, loading: false, reload: () => {} }),
}));

import { KeyRows, KeysSection } from './keys';

const key = { id: 'k1', name: 'Ops script', createdAt: '2026-12-01T10:00:00Z', lastUsedAt: null };

it('says there are no keys', () => {
  expect(renderToStaticMarkup(<KeyRows keys={[]} onRevoke={() => {}} />)).toContain('No API keys');
});

it('does not say there are no keys while they load', () => {
  const html = renderToStaticMarkup(<KeyRows keys={[]} loading onRevoke={() => {}} />);
  expect(html).not.toContain('No API keys');
});

it('lists a key by name, created and last used, with Revoke and nothing else', () => {
  const html = renderToStaticMarkup(<KeyRows keys={[key as ApiKey]} onRevoke={() => {}} />);
  for (const text of ['Ops script', 'Created', 'Last used', 'Never', 'Revoke'])
    expect(html).toContain(text);
  for (const text of ['Expires', 'Role', 'Permissions']) expect(html).not.toContain(text);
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
