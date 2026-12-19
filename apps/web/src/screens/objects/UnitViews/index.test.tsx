import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Me } from '@/api';

const load = vi.hoisted(() => ({
  result: { data: null, error: null } as { data: unknown; error: string | null },
}));

vi.mock('@/api', () => ({ useLoad: () => load.result }));
vi.mock('@/components/domain/UnitsField', () => ({
  UnitsField: () => <span data-units-field />,
}));
vi.mock('@/domain/period', () => ({ useSpan: () => ({}) }));
vi.mock('@/screens/unit/general/editor', () => ({
  ViewsEditor: ({ unit, picker }: { unit?: { id: string }; picker?: ReactNode }) => (
    <div data-editor={unit?.id}>{picker}</div>
  ),
}));

import { UnitViewsSettings } from './index';

const render = () => renderToStaticMarkup(<UnitViewsSettings me={{} as Me} />);

beforeEach(() => {
  load.result = { data: null, error: null };
});

describe('UnitViewsSettings', () => {
  it('shows the skeleton while the fleet is loading', () => {
    const html = render();
    expect(html).toContain('skeleton');
  });

  it('shows the failure instead of a permanent skeleton', () => {
    load.result = { data: null, error: 'vehicles unavailable' };
    const html = render();
    expect(html).toContain('vehicles unavailable');
    expect(html).not.toContain('skeleton');
  });

  it('says there are no units instead of mounting the editor without one', () => {
    load.result = { data: { vehicles: [] }, error: null };
    const html = render();
    expect(html).toContain('No units yet');
    expect(html).not.toContain('data-editor');
  });

  it('mounts the editor over the picked unit', () => {
    load.result = { data: { vehicles: [{ id: 'v1' }] }, error: null };
    const html = render();
    expect(html).toContain('data-editor="v1"');
    expect(html).toContain('data-units-field');
  });
});
