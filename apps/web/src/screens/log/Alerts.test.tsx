import type { AlertFiring } from '@routly/contract';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { Result } from './Alerts';

const action: AlertFiring['actions'][number] = {
  index: 0,
  kind: 'video',
  status: 'waiting',
  tries: 0,
  result: null,
  error: null,
  updatedAt: '2026-12-15T10:00:00.000Z',
};

const firing = (status: AlertFiring['status'], actions: AlertFiring['actions']): AlertFiring => ({
  id: 'f1',
  alertId: 'a1',
  alertName: 'Speeding',
  unitId: 'u1',
  unitName: 'Van 1',
  at: '2026-12-15T10:00:00.000Z',
  edge: 'start',
  status,
  trigger: {},
  actions,
});

const html = (f: AlertFiring) =>
  renderToStaticMarkup(
    <MemoryRouter>
      <Result firing={f} />
    </MemoryRouter>,
  );

describe('a firing result', () => {
  it("shows a late firing's actions beside its status badge", () => {
    const out = html(firing('late', [action]));
    expect(out).toContain('Arrived late');
    expect(out).toContain('Video');
  });

  it('shows the actions alone for a fired firing', () => {
    const out = html(firing('fired', [action]));
    expect(out).not.toContain('Fired');
    expect(out).toContain('Video');
  });

  it('shows a firing with no actions as its status alone', () => {
    expect(html(firing('cooled', []))).toContain('Cooling down');
  });
});
