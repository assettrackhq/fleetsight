import type { ComponentType } from 'react';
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

vi.mock('./Shell', () => ({ useMe: () => state.me }));

import { AlertsSettings } from './Alerts';
import { leftArrival, SensorTemplatesSettings } from './SensorTemplates';

const html = (Screen: ComponentType, path: string) =>
  renderToStaticMarkup(
    <MemoryRouter initialEntries={[path]}>
      <Screen />
    </MemoryRouter>,
  );

beforeEach(() => {
  state.me = me;
  state.data = {
    '/alerts': { alerts: [] },
    '/sensor-templates': { templates: [] },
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
    const out = html(AlertsSettings, '/settings/templates/alerts');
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
    const out = html(AlertsSettings, '/settings/templates/alerts?q=zzz');
    expect(out).toContain('Nothing matches');
    expect(out.indexOf('Nothing matches')).toBeLessThan(out.indexOf('New alert'));
  });

  it('hides the new alert row for a role without write permission, keeping the log link', () => {
    state.me = { ...me, role: 'viewer' };
    const out = html(AlertsSettings, '/settings/templates/alerts');
    expect(out).toContain('No alerts yet');
    expect(out).toContain('View alert log');
    expect(out).not.toContain('New alert');
  });
});

describe('SensorTemplatesSettings list', () => {
  it('offers a new template row under the empty message', () => {
    const out = html(SensorTemplatesSettings, '/settings/templates/sensors');
    expect(out).toContain('No sensor templates yet');
    expect(out.indexOf('No sensor templates yet')).toBeLessThan(out.indexOf('New template'));
  });

  it('keeps the new template row when the search finds nothing', () => {
    state.data['/sensor-templates'] = {
      templates: [{ id: 't1', name: 'Alpha', units: 0 }],
    };
    const out = html(SensorTemplatesSettings, '/settings/templates/sensors?q=zzz');
    expect(out).toContain('Nothing matches');
    expect(out.indexOf('Nothing matches')).toBeLessThan(out.indexOf('New template'));
  });

  it('hides the new template row for a role without write permission', () => {
    state.me = { ...me, role: 'viewer' };
    const out = html(SensorTemplatesSettings, '/settings/templates/sensors');
    expect(out).toContain('No sensor templates yet');
    expect(out).not.toContain('New template');
  });

  it('opens the new template directly on its editor, without an add step', () => {
    const out = html(SensorTemplatesSettings, '/settings/templates/sensors/new');
    expect(out).toContain('From unit');
    expect(out).toContain('Sensors');
    expect(out).toContain('Add sensor');
    expect(out).toContain('Name the template first');
  });

  it('keeps a created template and its arrival while the move from /new is pending', () => {
    expect(leftArrival('new', 't1')).toBe(false);
    expect(leftArrival('t1', 't1')).toBe(false);
    expect(leftArrival(null, 't1')).toBe(true);
    expect(leftArrival('t2', 't1')).toBe(true);
  });
});
