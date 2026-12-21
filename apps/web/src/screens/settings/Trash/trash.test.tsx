// What the Trash section reads and offers: deleted records keep their name, who deleted them and
// when they leave for good, while only an owner may drop one before its days are up.

import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TrashItem } from '@/api';
import { me as owner } from '@/mock/fixtures/people';

const state = vi.hoisted(() => ({
  me: null as typeof owner | null,
  data: null as { items: TrashItem[] } | null,
  post: vi.fn(),
}));

vi.mock('@/api', async (original) => {
  const real = await original<typeof import('@/api')>();
  return {
    ...real,
    api: { ...real.api, post: state.post },
    useLoad: () => ({ data: state.data, error: null, loading: false, reload: () => {} }),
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

const html = () =>
  renderToStaticMarkup(
    <MemoryRouter>
      <TrashSettings />
    </MemoryRouter>,
  );

beforeEach(() => {
  state.me = owner;
  state.data = { items };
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
});
