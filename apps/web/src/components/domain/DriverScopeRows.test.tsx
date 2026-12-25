import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/domain/drivers', () => ({
  useDrivers: () => ({
    drivers: [{ driver: { id: 'd1', name: 'Anna' } }],
    groups: [
      { id: 'g1', name: 'Night', deletedAt: null, driverIds: ['d1'] },
      { id: 'gone', name: 'Former group', deletedAt: '2026-01-01T00:00:00Z', driverIds: [] },
    ],
    loading: false,
    error: null,
    reload: () => {},
  }),
}));

import { DriverScopeRows } from '@/components/domain/DriverScopeRows';

function render(driverIds?: string[], driverGroupIds?: string[]) {
  let next: { driverIds?: string[]; driverGroupIds?: string[] } = {};
  const onScope = (scope: typeof next) => {
    next = scope;
  };
  const html = renderToStaticMarkup(
    <DriverScopeRows scope={{ driverIds, driverGroupIds }} onScope={onScope} />,
  );
  return { html, next };
}

describe('the report and alert driver scope', () => {
  it('renders selected drivers and explains current groups', () => {
    const { html } = render(['d1'], ['g1']);
    expect(html).toContain('1 selected');
    expect(html).toContain('live membership');
    expect(html).toContain('Night');
  });
  it('keeps a soft-deleted reference with a warning rather than silently widening', () => {
    const { html } = render(undefined, ['gone']);
    expect(html).toContain('Former group');
    expect(html).toContain('Deleted');
  });
  it('keeps a missing or invisible reference explicit', () => {
    const { html } = render(undefined, ['unknown-group']);
    expect(html).toContain('Deleted or unavailable');
    expect(html).toContain('unknown-group');
  });
  it('renders no drivers or groups as a choice of none, not every unit', () => {
    expect(render().html).toContain('All');
  });
});
