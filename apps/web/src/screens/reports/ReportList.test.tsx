import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SavedReport } from '@/api';
import { saved } from '@/mock/fixtures/reports';
import { ReportList } from '../Reports';
import { sourceLabel } from './spec';

type Bar = {
  chips: { key: string; label: string; onRemove: () => void }[];
  picks: { group: string; label: string; pick: () => void }[];
  onText?: (text: string) => void;
};

const state = vi.hoisted(() => ({
  params: new URLSearchParams(),
  set: vi.fn(),
  go: vi.fn(),
  table: undefined as { onRowClick?: (row: SavedReport) => void } | undefined,
  bar: undefined as Bar | undefined,
  catalog: { sources: [{ source: 'trips' }, { source: 'events' }] } as {
    sources: { source: string }[];
  } | null,
}));

vi.mock('react-router-dom', async (actual) => ({
  ...(await actual<typeof import('react-router-dom')>()),
  useLocation: () => ({ state: null }),
  useSearchParams: () => [state.params, state.set],
}));

vi.mock('@/api', () => ({
  useLoad: () => ({ data: state.catalog, error: null }),
}));

vi.mock('@/components/nav', () => ({ useGo: () => state.go }));

vi.mock('@/components/domain/FindBar', () => ({
  FindBar: (props: Bar) => {
    state.bar = props;
    return null;
  },
}));

vi.mock('@/components/ui/table', () => ({
  DataTable: ({
    rows,
    columns,
    onRowClick,
    empty,
  }: {
    rows?: SavedReport[];
    columns: { key: string; cell: (row: SavedReport) => ReactNode }[];
    onRowClick?: (row: SavedReport) => void;
    empty?: ReactNode;
  }) => {
    state.table = { onRowClick };
    return rows?.length ? (
      <div>
        {rows.map((row) => (
          <div key={row.id}>
            {columns.map((c) => (
              <span key={c.key}>{c.cell(row)}</span>
            ))}
          </div>
        ))}
      </div>
    ) : (
      empty
    );
  },
}));

const trips = saved.find((one) => one.id === 'trips');
const alarms = saved.find((one) => one.id === 'sr1');
if (!trips || !alarms) throw new Error('the report fixtures need Trips and Alarms');
const templates = [trips, alarms];
const show = () => renderToStaticMarkup(<ReportList templates={templates} active={trips.id} />);

beforeEach(() => {
  state.params = new URLSearchParams();
  state.bar = undefined;
  state.table = undefined;
  state.go.mockReset();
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

describe('ReportList URL filters', () => {
  it('reads the text and source filters from the address', () => {
    state.params = new URLSearchParams('q=alar&source=events');
    const html = show();
    expect(html).toContain('Alarms by type, weekly');
    expect(html).not.toContain('>Trips<');
    expect(state.bar?.chips.map((c) => c.key)).toEqual(['q', 'source']);
    expect(state.bar?.chips[0]?.label).toBe('alar');
    expect(state.bar?.chips[1]?.label).toBe(sourceLabel('events'));
  });

  it('writes filters to the address and leaves defaults out', () => {
    state.params = new URLSearchParams('page=3');
    show();
    expect(state.bar?.chips).toEqual([]);

    state.bar?.onText?.('alar');
    expect(state.params.get('q')).toBe('alar');
    expect(state.params.get('page')).toBeNull();
    expect(show()).toContain('Alarms by type, weekly');
    expect(show()).not.toContain('>Trips<');

    state.bar?.picks.find((p) => p.label === sourceLabel('events'))?.pick();
    expect(state.params.get('source')).toBe('events');
    expect(state.params.get('q')).toBe('alar');

    state.bar?.chips.find((c) => c.key === 'q')?.onRemove();
    expect(state.params.get('q')).toBeNull();
    expect(show()).toContain('Alarms by type, weekly');

    state.bar?.onText?.('');
    expect(state.params.has('q')).toBe(false);
  });

  it('keeps the filters when another template is chosen', () => {
    state.params = new URLSearchParams('q=alar&source=events');
    show();
    expect(state.table?.onRowClick).toBeTypeOf('function');
    state.table?.onRowClick?.(alarms);
    expect(state.go).toHaveBeenCalledWith(`/reports/${alarms.id}?q=alar&source=events`);
  });
});
