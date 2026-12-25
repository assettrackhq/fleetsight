import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { FlatHost } from '@/components/layout/ContentContext';
import type { Draft } from './model';

const probe = vi.hoisted(() => ({
  onInput: undefined as ((text: string) => void) | undefined,
}));

vi.mock('@/api', async (original) => ({
  ...(await original<typeof import('@/api')>()),
  useLoad: () => ({ data: null, error: null, loading: false, reload: () => {} }),
}));

vi.mock('@/components/ui/setting-rows', async (original) => {
  const actual = await original<typeof import('@/components/ui/setting-rows')>();
  return {
    ...actual,
    FieldRow: (props: { label?: string; value: string; onInput?: (text: string) => void }) => {
      if (props.label === 'Name') probe.onInput = props.onInput;
      return <input aria-label="name probe" value={props.value} readOnly />;
    },
  };
});

import { blank } from './draft';
import { AlertPanel } from './panel';

const existing = { ...blank('u1'), id: 'a1', name: 'Saved' } as Draft;

describe('AlertPanel rename', () => {
  it('lets an existing alert rename while typing, so Save enables before the field leaves', () => {
    const onChange = vi.fn();
    renderToStaticMarkup(
      <MemoryRouter>
        <FlatHost.Provider value>
          <AlertPanel
            edit={existing}
            people={[]}
            units={[]}
            groups={[]}
            eventTypes={[]}
            mayWrite
            busy={false}
            dirty={false}
            onChange={onChange}
            onClose={() => {}}
            onSave={() => {}}
            onDelete={() => {}}
            items={[]}
            flat
          />
        </FlatHost.Provider>
      </MemoryRouter>,
    );
    const onInput = probe.onInput;
    if (!onInput) throw new Error('name field did not expose onInput');
    onInput('Renamed');
    expect(onChange).toHaveBeenCalledWith({ name: 'Renamed' });
  });
});
