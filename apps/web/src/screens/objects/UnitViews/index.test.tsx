import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Me } from '@/api';

const load = vi.hoisted(() => ({
  result: { data: null, error: null } as { data: unknown; error: string | null },
}));

const state = vi.hoisted(() => ({
  params: new URLSearchParams(),
  set: vi.fn(),
  picker: undefined as
    | { onChange?: (next: { unitIds: string[]; groupIds: string[] }) => void }
    | undefined,
}));

vi.mock('react-router-dom', async (actual) => ({
  ...(await actual<typeof import('react-router-dom')>()),
  useLocation: () => ({ state: null }),
  useSearchParams: () => [state.params, state.set],
}));
vi.mock('@/api', () => ({ useLoad: () => load.result }));
vi.mock('@/components/domain/UnitsField', () => ({
  UnitsField: (props: { onChange?: (next: { unitIds: string[]; groupIds: string[] }) => void }) => {
    state.picker = props;
    return <span data-units-field />;
  },
}));
vi.mock('@/domain/period', () => ({ useSpan: () => ({}) }));
vi.mock('@/screens/unit/general/editor', () => ({
  ViewsEditor: ({ unit, picker }: { unit?: { id: string }; picker?: ReactNode }) => (
    <div data-editor={unit?.id}>{picker}</div>
  ),
}));

import { UnitViewsSettings } from './index';

const render = () => renderToStaticMarkup(<UnitViewsSettings me={{} as Me} />);
const fleet = { vehicles: [{ id: 'v1' }, { id: 'v2' }] };

beforeEach(() => {
  load.result = { data: null, error: null };
  state.params = new URLSearchParams();
  state.picker = undefined;
  state.set.mockReset();
  state.set.mockImplementation(
    (next: URLSearchParams | ((prev: URLSearchParams) => URLSearchParams)) => {
      state.params =
        typeof next === 'function'
          ? next(new URLSearchParams(state.params))
          : new URLSearchParams(next);
    },
  );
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

  it('reads the picked unit from the address and falls back to the first', () => {
    load.result = { data: fleet, error: null };
    state.params = new URLSearchParams('unit=v2');
    expect(render()).toContain('data-editor="v2"');
    state.params = new URLSearchParams('unit=missing');
    expect(render()).toContain('data-editor="v1"');
  });

  it('writes the picked unit to the address and leaves the default out', () => {
    load.result = { data: fleet, error: null };
    expect(render()).toContain('data-editor="v1"');
    expect(state.params.has('unit')).toBe(false);

    state.picker?.onChange?.({ unitIds: ['v2'], groupIds: [] });
    expect(state.params.get('unit')).toBe('v2');
    expect(render()).toContain('data-editor="v2"');

    state.picker?.onChange?.({ unitIds: ['v1'], groupIds: [] });
    expect(state.params.has('unit')).toBe(false);
    expect(render()).toContain('data-editor="v1"');
  });
});
