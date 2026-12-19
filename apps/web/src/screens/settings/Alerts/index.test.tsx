import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Me } from '@/api';
import { me } from '@/mock/fixtures/people';

const state = vi.hoisted(() => ({
  me: null as Me | null,
  data: {} as Record<string, unknown>,
}));

vi.mock('@/api', async (original) => ({
  ...(await original<typeof import('@/api')>()),
  useLoad: (path: string | null) => ({
    data: path ? (state.data[path] ?? null) : null,
    error: null,
    loading: false,
    reload: () => {},
  }),
}));

vi.mock('../Shell', () => ({ useMe: () => state.me }));

import { AlertsSettings } from './index';

const html = (path: string) =>
  renderToStaticMarkup(
    <MemoryRouter initialEntries={[path]}>
      <AlertsSettings />
    </MemoryRouter>,
  );

beforeEach(() => {
  state.me = me;
  state.data = {
    '/alerts': { alerts: [] },
    '/vehicles': { vehicles: [] },
    '/users': { users: [] },
    '/settings': { eventTypes: [] },
    '/unit-groups': { groups: [] },
    '/zones': { zones: [] },
    '/zone-groups': { groups: [] },
  };
});

describe('AlertsSettings list', () => {
  it('puts the alert log link on the search row and the new alert row under the empty message', () => {
    const out = html('/settings/templates/alerts');
    expect(out).toContain('View alert log');
    expect(out).toContain('href="/log/alerts"');
    expect(out).toContain('No alerts yet');
    expect(out.indexOf('No alerts yet')).toBeLessThan(out.indexOf('New alert'));
  });

  it('keeps the new alert row when the search finds nothing', () => {
    state.data['/alerts'] = {
      alerts: [
        {
          id: 'a1',
          name: 'Alpha',
          level: 'low',
          trigger: { kind: 'speed', test: 'above', above: 80 },
          timing: { forAtLeastS: 0 },
          edges: ['start'],
          actions: [],
          units: { unitIds: [], groupIds: [] },
          enabled: true,
          lastFiredAt: null,
        },
      ],
    };
    const out = html('/settings/templates/alerts?q=zzz');
    expect(out).toContain('Nothing matches');
    expect(out.indexOf('Nothing matches')).toBeLessThan(out.indexOf('New alert'));
  });

  it('hides the new alert row for a role without write permission, keeping the log link', () => {
    state.me = { ...me, role: 'viewer' };
    const out = html('/settings/templates/alerts');
    expect(out).toContain('No alerts yet');
    expect(out).toContain('View alert log');
    expect(out).not.toContain('New alert');
  });
});
