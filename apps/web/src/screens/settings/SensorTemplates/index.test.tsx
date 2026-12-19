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

import { leftArrival, SensorTemplatesSettings } from './index';

const html = (path: string) =>
  renderToStaticMarkup(
    <MemoryRouter initialEntries={[path]}>
      <SensorTemplatesSettings />
    </MemoryRouter>,
  );

beforeEach(() => {
  state.me = me;
  state.data = {
    '/sensor-templates': { templates: [] },
    '/vehicles': { vehicles: [] },
  };
});

describe('SensorTemplatesSettings list', () => {
  it('offers a new template row under the empty message', () => {
    const out = html('/settings/templates/sensors');
    expect(out).toContain('No sensor templates yet');
    expect(out.indexOf('No sensor templates yet')).toBeLessThan(out.indexOf('New template'));
  });

  it('keeps the new template row when the search finds nothing', () => {
    state.data['/sensor-templates'] = {
      templates: [{ id: 't1', name: 'Alpha', units: 0 }],
    };
    const out = html('/settings/templates/sensors?q=zzz');
    expect(out).toContain('Nothing matches');
    expect(out.indexOf('Nothing matches')).toBeLessThan(out.indexOf('New template'));
  });

  it('hides the new template row for a role without write permission', () => {
    state.me = { ...me, role: 'viewer' };
    const out = html('/settings/templates/sensors');
    expect(out).toContain('No sensor templates yet');
    expect(out).not.toContain('New template');
  });

  it('opens the new template directly on its editor, without an add step', () => {
    const out = html('/settings/templates/sensors/new');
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
