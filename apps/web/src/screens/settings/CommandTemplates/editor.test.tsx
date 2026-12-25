import type { CommandTemplate, CommandTemplates } from '@routly/contract';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { expect, it, vi } from 'vitest';

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
vi.stubGlobal('window', {
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  addEventListener() {},
  removeEventListener() {},
});

const { patch, get } = vi.hoisted(() => ({ patch: vi.fn(), get: vi.fn() }));
const loadResult = vi.hoisted(() =>
  vi.fn<
    (path: string) => {
      data: CommandTemplates | null;
      loading: boolean;
      error: string | null;
      reload: () => void;
    }
  >(() => ({
    data: { templates: [original], page: 1, pageSize: 50, total: 1 },
    loading: false,
    error: null,
    reload: vi.fn(),
  })),
);
vi.mock('@/api', async (load) => ({
  ...(await load<typeof import('@/api')>()),
  api: { patch, get },
  useLoad: (path: string) => loadResult(path),
  say: vi.fn(),
}));
vi.mock('@/components/ui/field/select', () => ({
  Select: ({ children, ...props }: React.ComponentProps<'select'>) => (
    <select {...props}>{children}</select>
  ),
}));
vi.mock('../Shell', () => ({ useMe: () => ({ role: 'owner' }) }));

import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { Question } from './draft';
import { CommandTemplateEditor } from './editor';
import { CommandFields } from './fields';
import { CommandTemplatesSettings } from './index';

const original: CommandTemplate = {
  id: 'same-template',
  name: 'Saved name',
  command: 'output.set',
  protocol: 'teltonika',
  profile: 'FMB',
  properties: { index: 1, on: false },
  revision: 1,
  ownerId: null,
  ownerName: null,
  createdBy: null,
  createdByName: null,
  createdAt: '2026-12-25T05:19:45.561Z',
  updatedAt: '2026-12-25T05:19:45.561Z',
};
const wrap = (children: React.ReactNode) => <MemoryRouter>{children}</MemoryRouter>;
const SettingsRoute = () => (
  <MemoryRouter initialEntries={['/settings/templates/commands/same-template?page=2']}>
    <Routes>
      <Route path="/settings/templates/commands/*" element={<CommandTemplatesSettings />} />
    </Routes>
  </MemoryRouter>
);
const callbacks = { onClose: vi.fn(), onSaved: vi.fn(), onDeleted: vi.fn(), onRun: vi.fn() };
const text = (node: ReactTestInstance | string): string =>
  typeof node === 'string' ? node : node.children.map(text).join('');
const bodyText = (root: ReactTestRenderer) => text(root.root);
const output = (root: ReactTestRenderer) => root.root.findAllByType('select')[2]!;
const change = (node: ReactTestInstance, value: string) =>
  act(() => {
    node.props.onChange({ target: { value }, currentTarget: { value } });
  });

it('renders a Settings API timestamp as a table date without an error boundary', async () => {
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(
      <MemoryRouter>
        <CommandTemplatesSettings />
      </MemoryRouter>,
    );
  });
  const cells = renderer.root.findAllByType('td').map(text);
  expect(cells).toContain('Saved name');
  expect(cells).toContain('25 Dec 2026');
  expect(bodyText(renderer)).not.toContain('Invalid time value');
  act(() => {
    renderer.unmount();
  });
});
it('retains the saved editor when a stale listing or error follows a save', async () => {
  const made = {
    ...original,
    name: 'Fresh name',
    revision: 2,
    properties: { index: 4, on: false },
  };
  patch.mockResolvedValue(made);
  get.mockResolvedValue(original);
  let listing = [] as CommandTemplate[];
  const reload = vi.fn();
  loadResult.mockImplementation(() => ({
    data: { templates: listing, page: 2, pageSize: 50, total: 1 },
    loading: false,
    error: null,
    reload,
  }));
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(<SettingsRoute />);
  });
  expect(get).toHaveBeenCalledWith('/commands/templates/same-template');
  change(output(renderer), '4');
  await act(async () => {
    renderer.root.findByProps({ variant: 'primary', disabled: false }).props.onClick();
  });
  expect(bodyText(renderer)).toContain('Fresh name');
  expect(output(renderer).props.value).toBe('4');
  listing = [original];
  loadResult.mockImplementation(() => ({
    data: { templates: listing, page: 1, pageSize: 50, total: 1 },
    loading: false,
    error: null,
    reload,
  }));
  await act(async () => {
    renderer.update(<SettingsRoute />);
  });
  expect(bodyText(renderer)).toContain('Fresh name');
  expect(bodyText(renderer)).toContain('Revision: 2');
  expect(output(renderer).props.value).toBe('4');
  loadResult.mockReturnValue({
    data: null,
    loading: false,
    error: 'List failed',
    reload,
  });
  await act(async () => {
    renderer.update(<SettingsRoute />);
  });
  expect(bodyText(renderer)).toContain('Fresh name');
  expect(bodyText(renderer)).toContain('Revision: 2');
  expect(reload).toHaveBeenCalledTimes(1);
  act(() => {
    renderer.unmount();
  });
});

it('moves a vanished settings page back to a reachable result without losing its editor', async () => {
  loadResult.mockImplementation((path: string) => ({
    data:
      path === '/commands/templates?page=2&pageSize=50'
        ? { templates: [original], page: 2, pageSize: 50, total: 1 }
        : { templates: [original], page: 1, pageSize: 50, total: 1 },
    loading: false,
    error: null,
    reload: vi.fn(),
  }));
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(<SettingsRoute />);
  });
  expect(bodyText(renderer)).toContain('Saved name');
  expect(loadResult).toHaveBeenLastCalledWith('/commands/templates?page=1&pageSize=50');
  expect(bodyText(renderer)).toContain('Saved name');
  act(() => {
    renderer.unmount();
  });
});

it('uses the served template cap when the Settings pager moves between pages', async () => {
  loadResult.mockReturnValue({
    data: { templates: [original], page: 2, pageSize: 1, total: 3 },
    loading: false,
    error: null,
    reload: vi.fn(),
  });
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(
      <MemoryRouter initialEntries={['/settings/templates/commands?page=2']}>
        <CommandTemplatesSettings />
      </MemoryRouter>,
    );
  });
  expect(bodyText(renderer)).toContain('Page 2 of 3');
  await act(async () => {
    renderer.root.findByProps({ children: 'Next' }).props.onClick();
  });
  expect(loadResult).toHaveBeenLastCalledWith('/commands/templates?page=3&pageSize=50');
  act(() => {
    renderer.unmount();
  });
});

it('preserves sequential raw text, duplicates and stable numeric row identities', () => {
  let latest: Question = {
    command: 'config.set',
    protocol: 'teltonika',
    profile: 'FMB',
    draft: {
      values: [
        { id: 'row-0', key: 'ignition', value: '1, comma and; terminator' },
        { id: 'row-1', key: 'same-key', value: 'retained' },
      ],
    },
  };
  let renderer!: ReactTestRenderer;
  const fields = () => (
    <CommandFields
      question={latest}
      change={(next) => {
        latest = next;
        act(() => {
          renderer.update(fields());
        });
      }}
    />
  );
  act(() => {
    renderer = create(fields());
  });
  const keys = () =>
    renderer.root.findAllByType('input').filter((node) => node.props['aria-label'] === 'Parameter');
  for (const value of ['ignition,', 'ignition, ', 'ignition, movement', 'same-key']) {
    change(keys()[0]!, value);
    expect(keys()[0]!.props.value).toBe(value);
    expect(keys()).toHaveLength(2);
    expect(latest.draft?.values?.map((row) => row.id)).toEqual(['row-0', 'row-1']);
  }
  for (const value of ['1,', '1, ', '1, and; keep'])
    change(
      renderer.root
        .findAllByType('input')
        .filter((node) => node.props['aria-label'] === 'Value')[0]!,
      value,
    );
  expect(latest.draft?.values).toEqual([
    { id: 'row-0', key: 'same-key', value: '1, and; keep' },
    { id: 'row-1', key: 'same-key', value: 'retained' },
  ]);
  act(() => {
    renderer.unmount();
  });
});

it('keeps a saved revision and output ahead of a deferred stale list response', async () => {
  const made = {
    ...original,
    name: 'Fresh name',
    revision: 2,
    properties: { index: 4, on: false },
    updatedAt: '2026-12-25T05:19:45.734Z',
  };
  patch.mockResolvedValue(made);
  let renderer!: ReactTestRenderer;
  const saved = (next: CommandTemplate) =>
    renderer.update(
      wrap(
        <CommandTemplateEditor
          key="same-template"
          {...callbacks}
          template={next}
          onSaved={saved}
        />,
      ),
    );
  await act(async () => {
    renderer = create(
      wrap(
        <CommandTemplateEditor
          key="same-template"
          {...callbacks}
          template={original}
          onSaved={saved}
        />,
      ),
    );
  });
  change(output(renderer), '4');
  await act(async () => {
    renderer.root.findByProps({ variant: 'primary', disabled: false }).props.onClick();
  });
  expect(bodyText(renderer)).toContain('Fresh name');
  expect(bodyText(renderer)).toContain('Revision: 2');
  expect(output(renderer).props.value).toBe('4');
  await act(async () => {
    renderer.update(
      wrap(<CommandTemplateEditor {...callbacks} key="same-template" template={original} />),
    );
  });
  expect(bodyText(renderer)).toContain('Fresh name');
  expect(output(renderer).props.value).toBe('4');
  expect(patch).toHaveBeenCalledWith(
    '/commands/templates/same-template',
    expect.objectContaining({
      question: {
        command: 'output.set',
        protocol: 'teltonika',
        profile: 'FMB',
        properties: { index: 4, on: false },
      },
      revision: 1,
    }),
  );
  act(() => {
    renderer.unmount();
  });
});
