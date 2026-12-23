// What the Trash section reads and offers: deleted records keep their name, who deleted them and
// when they leave for good, while only an owner may drop one before its days are up.

import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TrashItem, TrashList } from '@/api';
import { me as owner } from '@/mock/fixtures/people';

const state = vi.hoisted(() => ({
  me: null as typeof owner | null,
  data: null as TrashList | null,
  path: '',
  post: vi.fn(),
}));

vi.mock('@/api', async (original) => {
  const real = await original<typeof import('@/api')>();
  return {
    ...real,
    api: { ...real.api, post: state.post },
    useLoad: (path: string) => {
      state.path = path;
      return { data: state.data, error: null, loading: false, reload: () => {} };
    },
    useSend: () => ({
      send: (run: () => Promise<unknown>) => run(),
      busy: false,
      error: null,
      clear: () => {},
    }),
  };
});

vi.mock('../Shell', () => ({ useMe: () => state.me }));

import { restoreTrash, TrashSettings } from './index';

const items: TrashItem[] = [
  {
    id: 't1',
    kind: 'vehicle',
    recordId: 'v1',
    label: 'Van 12',
    deletedBy: 'u1',
    deletedByName: 'Alex Berg',
    deletedAt: '2026-12-20T09:00:00.000Z',
    purgeAfter: '2027-01-19T09:00:00.000Z',
  },
  {
    id: 't2',
    kind: 'zone_group',
    recordId: 'g1',
    label: 'Depot zones',
    deletedBy: null,
    deletedByName: '',
    deletedAt: '2026-12-19T09:00:00.000Z',
    purgeAfter: '2027-01-18T09:00:00.000Z',
  },
];

const html = (entry = '/') =>
  renderToStaticMarkup(
    <MemoryRouter initialEntries={[entry]}>
      <TrashSettings />
    </MemoryRouter>,
  );

beforeEach(() => {
  state.me = owner;
  state.data = { items, total: items.length, page: 1, pageSize: 50 };
  state.path = '';
  state.post.mockReset();
  state.post.mockResolvedValue(items[0]);
});

describe('TrashSettings', () => {
  it('lists each deleted record with its label and kind name', () => {
    const out = html();
    expect(out).toContain('Van 12');
    expect(out).toContain('Depot zones');
    expect(out).toContain('Unit');
    expect(out).toContain('Zone group');
    expect(out).toContain('Restore');
    expect(out).toContain('Delete forever');
  });

  it('leaves Delete forever off for a non-owner', () => {
    state.me = { ...owner, role: 'operator' };
    const out = html();
    expect(out).toContain('Restore');
    expect(out).not.toContain('Delete forever');
  });

  it('restores a record through its trash id', async () => {
    await restoreTrash(items[0]!);
    expect(state.post).toHaveBeenCalledWith('/trash/t1/restore');
  });

  it('asks the server for the page in the URL and reaches the last one', () => {
    state.data = { items, total: 120, page: 2, pageSize: 50 };
    const out = html('/?page=2');
    expect(state.path).toBe('/trash?page=2&pageSize=50');
    expect(out).toContain('Page 2 of 3');
    expect(out).toContain('Previous');
    expect(out).toContain('Next');
  });

  it('hides the pager while everything fits on one page', () => {
    const out = html();
    expect(state.path).toBe('/trash?page=1&pageSize=50');
    expect(out).not.toContain('Page 1 of');
  });

  it('sends the search text to the server so every page is searched', () => {
    state.data = { items: [], total: 0, page: 1, pageSize: 50 };
    const out = html('/?q=Depot');
    expect(state.path).toBe('/trash?page=1&pageSize=50&q=Depot');
    expect(out).toContain('Depot');
  });
});
