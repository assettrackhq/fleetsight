import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  sendError: null as string | null,
  clear: vi.fn(),
  send: vi.fn(),
  confirmProps: undefined as Record<string, unknown> | undefined,
  menuItems: [] as { tone?: string; label?: string; onSelect?: () => void }[],
}));

vi.mock('@/access', () => ({
  can: () => true,
}));

vi.mock('@/api', async (original) => ({
  ...(await original<typeof import('@/api')>()),
  useSend: () => ({
    send: mocks.send,
    busy: false,
    error: mocks.sendError,
    clear: mocks.clear,
  }),
}));

vi.mock('@/domain/unitGroups', () => ({
  useUnitGroups: () => ({ groups: [], error: null, reload: vi.fn() }),
}));

vi.mock('./views', async (original) => ({
  ...(await original<typeof import('./views')>()),
  useFleetViews: () => ({
    views: [{ id: 'v1', version: 1, name: 'Custom View', cards: [], shownOn: { unitId: 'u1' } }],
    deleted: [],
    error: null,
    reload: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
  }),
}));

vi.mock('@/components/ui/menu', async (original) => ({
  ...(await original<typeof import('@/components/ui/menu')>()),
  GearMenu: (props: { items: { tone?: string; label?: string; onSelect?: () => void }[] }) => {
    mocks.menuItems = props.items;
    return createElement('div');
  },
}));

vi.mock('@/components/ui/modal', () => ({
  Confirm: (props: Record<string, unknown>) => {
    mocks.confirmProps = props;
    return createElement('div');
  },
}));

vi.mock('./grid', () => ({
  ViewGrid: () => createElement('div'),
}));

vi.mock('./deleted-views', () => ({
  DeletedViews: () => createElement('div'),
}));

vi.mock('../period', () => ({
  UnitPeriod: () => createElement('div'),
}));

import type { Me, Unit } from '@/api';
import { ViewsEditor } from './editor';

const unit = { id: 'u1', name: 'Truck 1', plate: '61 TR 01', model: 'FH' } as unknown as Unit;
const me = { id: 'm1', permissions: ['settings.write'] } as unknown as Me;
const when = { period: '24h' } as unknown as Parameters<typeof ViewsEditor>[0]['when'];

beforeEach(() => {
  mocks.sendError = null;
  mocks.clear.mockReset();
  mocks.send.mockReset();
  mocks.confirmProps = undefined;
  mocks.menuItems = [];
});

describe('ViewsEditor delete dialog', () => {
  it('shows sendError while open and clears it on close and before reopening', () => {
    mocks.sendError = 'Delete failed';
    renderToStaticMarkup(createElement(ViewsEditor, { unit, me, when }));

    expect(mocks.confirmProps?.body).toBe('Delete failed');

    (mocks.confirmProps?.onClose as (() => void) | undefined)?.();
    expect(mocks.clear).toHaveBeenCalledTimes(1);

    const deleteItem =
      mocks.menuItems.find((item) => item.tone === 'danger') ??
      mocks.menuItems[mocks.menuItems.length - 1];
    deleteItem?.onSelect?.();
    expect(mocks.clear).toHaveBeenCalledTimes(2);
  });

  it('shows the delete warning when sendError has been cleared', () => {
    mocks.sendError = null;
    renderToStaticMarkup(createElement(ViewsEditor, { unit, me, when }));

    expect(typeof mocks.confirmProps?.body).toBe('string');
    expect(mocks.confirmProps?.body).not.toBe('Delete failed');
    expect(String(mocks.confirmProps?.body)).toContain('Truck 1');
  });
});
