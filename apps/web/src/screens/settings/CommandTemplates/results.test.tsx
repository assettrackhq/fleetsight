import type { CommandTemplateRun, CommandTemplateRuns, CommandTemplates } from '@routly/contract';
import { MemoryRouter } from 'react-router-dom';
import {
  act,
  create,
  type ReactTestRenderer,
  type ReactTestRendererJSON,
} from 'react-test-renderer';
import { expect, it, vi } from 'vitest';
import type { Me, Unit } from '@/api';

const responses = new Map<string, CommandTemplateRuns | CommandTemplates>();
const paths: string[] = [];
vi.mock('@/api', async (original) => ({
  ...(await original<typeof import('@/api')>()),
  useLoad: (path: string | null) => {
    if (path) paths.push(path);
    return {
      data: (path ? responses.get(path) : null) ?? null,
      error: path && responses.has(path) && !responses.get(path) ? 'B response failed' : null,
      loading: false,
      reload: vi.fn(),
    };
  },
}));
vi.mock('@/components/ui/field/select', () => ({
  Select: ({ children, ...props }: React.ComponentProps<'select'>) => (
    <select {...props}>{children}</select>
  ),
}));
vi.mock('@/screens/settings/CommandTemplates/run', () => ({ RunTemplate: () => null }));

import { UnitTemplates } from '../../unit/commands/templates';
import { CommandResults, RunResults } from './results';

const run = (id: string, unitId: string): CommandTemplateRun => ({
  id,
  templateId: 'template',
  templateName: id,
  templateRevision: 1,
  groupId: null,
  unitIds: [unitId],
  actorId: null,
  actorName: 'Owner',
  command: 'reboot',
  profile: 'FMB',
  protocol: 'teltonika',
  properties: {},
  createdAt: '2026-12-25T05:19:45.561Z',
  targets: [
    {
      unitId,
      unitName: unitId,
      protocol: 'teltonika',
      compatible: true,
      commandId: null,
      state: null,
      reply: null,
      error: null,
      refusal: null,
    },
  ],
});
const page = (pageNumber = 1): CommandTemplateRuns => ({
  runs: [{ ...run('many', 'many-unit'), unitIds: ['one', 'two'] }],
  page: pageNumber,
  pageSize: 1,
  total: 2,
});
const template = (id: string): CommandTemplates['templates'][number] => ({
  id,
  name: id,
  command: 'reboot',
  profile: 'FMB',
  protocol: 'teltonika',
  properties: {},
  revision: 1,
  ownerId: null,
  ownerName: null,
  createdBy: null,
  createdByName: null,
  createdAt: run(id, id).createdAt,
  updatedAt: run(id, id).createdAt,
});
const body = (root: ReactTestRenderer) => {
  const text = (node: ReactTestRendererJSON | string | null): string =>
    typeof node === 'string' ? node : (node?.children?.map(text).join('') ?? '');
  return text((root.toJSON() ?? []) as never as ReactTestRendererJSON);
};
const button = (root: ReactTestRenderer, label: string) =>
  root.root.findAllByType('button').find((one) => one.children.includes(label))!;

it('never shows A under B and does not invent a refusal without a command outcome', async () => {
  responses.set('/commands/templates/results?runId=A&page=1&pageSize=50', {
    runs: [run('A', 'A-unit')],
    page: 1,
    pageSize: 50,
    total: 1,
  });
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(
      <MemoryRouter>
        <RunResults key="A" run={run('A', 'A-unit')} initiallyOpen />
      </MemoryRouter>,
    );
  });
  expect(body(root)).toContain('A-unit');
  responses.set(
    '/commands/templates/results?runId=B&page=1&pageSize=50',
    undefined as unknown as CommandTemplateRuns,
  );
  await act(async () => {
    root.update(
      <MemoryRouter>
        <RunResults key="B" run={run('B', 'B-unit')} initiallyOpen />
      </MemoryRouter>,
    );
  });
  expect(body(root)).not.toMatch(/A-unit|Refused/);
  expect(body(root)).toContain('Outcome pending');
  expect(body(root)).toContain('B response failed');
  act(() => {
    root.unmount();
  });
});

it('retains the known localized state beside a separate refusal and error', async () => {
  const failed = run('failed', 'failed-unit');
  failed.targets = [
    {
      ...failed.targets[0]!,
      commandId: 'known-command',
      state: 'answered',
      refusal: 'An operator cannot use this command.',
      error: 'The device rejected this command.',
    },
  ];
  responses.set('/commands/templates/results?runId=failed&page=1&pageSize=50', {
    runs: [failed],
    page: 1,
    pageSize: 50,
    total: 1,
  });
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(
      <MemoryRouter>
        <RunResults run={failed} initiallyOpen />
      </MemoryRouter>,
    );
  });
  expect(body(root)).toContain('Answered');
  expect(body(root)).toContain('An operator cannot use this command.');
  expect(body(root)).toContain('The device rejected this command.');
  expect(body(root)).not.toContain('Outcome pending');
  act(() => {
    root.unmount();
  });
});

it('keeps the localized refusal badge when no command was dispatched', async () => {
  const refused = run('refused', 'incompatible-unit');
  refused.targets = [
    {
      ...refused.targets[0]!,
      compatible: false,
      refusal: 'The unit does not support this command.',
    },
  ];
  responses.set('/commands/templates/results?runId=refused&page=1&pageSize=50', {
    runs: [refused],
    page: 1,
    pageSize: 50,
    total: 1,
  });
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(
      <MemoryRouter>
        <RunResults run={refused} initiallyOpen />
      </MemoryRouter>,
    );
  });
  expect(body(root)).toContain('Refused');
  expect(body(root)).toContain('The unit does not support this command.');
  expect(body(root)).not.toContain('Outcome pending');
  act(() => {
    root.unmount();
  });
});

it('uses the returned cap and recovers an empty last target page', async () => {
  responses.set('/commands/templates/results?runId=many&page=1&pageSize=50', page());
  responses.set('/commands/templates/results?runId=many&page=2&pageSize=50', {
    ...page(2),
    runs: [{ ...run('many', 'many-unit'), targets: [] }],
  });
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(
      <MemoryRouter>
        <RunResults run={run('many', 'many-unit')} initiallyOpen />
      </MemoryRouter>,
    );
  });
  expect(body(root)).toContain('Page 1 of 2');
  await act(async () => {
    button(root, 'Next').props.onClick();
  });
  expect(paths.at(-1)).toContain('runId=many&page=2');
  responses.set('/commands/templates/results?runId=many&page=2&pageSize=50', {
    ...page(2),
    pageSize: 10,
    total: 1,
    runs: [{ ...run('many', 'many-unit'), targets: [] }],
  });
  await act(async () => {
    root.update(
      <MemoryRouter>
        <RunResults run={run('many', 'many-unit')} initiallyOpen />
      </MemoryRouter>,
    );
  });
  expect(paths.at(-1)).toContain('runId=many&page=1');
  act(() => {
    root.unmount();
  });
});

it('recovers when a newly opened recent-run page no longer exists', async () => {
  responses.set('/commands/templates/results?page=1&pageSize=50', {
    runs: [run('first', 'one')],
    page: 1,
    pageSize: 50,
    total: 51,
  });
  responses.set('/commands/templates/results?page=2&pageSize=50', {
    runs: [],
    page: 2,
    pageSize: 50,
    total: 50,
  });
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(
      <MemoryRouter>
        <CommandResults />
      </MemoryRouter>,
    );
  });
  await act(async () => {
    button(root, 'Next').props.onClick();
  });
  expect(paths).toContain('/commands/templates/results?page=2&pageSize=50');
  const listPages = () =>
    paths.filter((path) => path.startsWith('/commands/templates/results?page='));
  expect(listPages().at(-1)).toBe('/commands/templates/results?page=1&pageSize=50');
  expect(body(root)).toContain('one');
  act(() => {
    root.unmount();
  });
});

it('keeps the freshest known targets while a later target page is loading', async () => {
  responses.set('/commands/templates/results?runId=many&page=1&pageSize=50', page());
  responses.delete('/commands/templates/results?runId=many&page=2&pageSize=50');
  // useLoad keeps the preceding answer on this resource while the next query is in flight.
  const pending = responses.get('/commands/templates/results?runId=many&page=1&pageSize=50');
  if (pending) responses.set('/commands/templates/results?runId=many&page=2&pageSize=50', pending);
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(
      <MemoryRouter>
        <RunResults run={run('many', 'many-unit')} initiallyOpen />
      </MemoryRouter>,
    );
  });
  await act(async () => {
    button(root, 'Next').props.onClick();
  });
  expect(paths.at(-1)).toContain('runId=many&page=2');
  expect(body(root)).toContain('many-unit');
  expect(body(root)).toContain('Page 1 of 2');
  expect(body(root)).not.toContain('Refused');
  act(() => {
    root.unmount();
  });
});

it('uses the served cap and recovers a vanished unit-template page', async () => {
  responses.set('/commands/templates?page=1&pageSize=20', {
    templates: [template('one')],
    page: 1,
    pageSize: 10,
    total: 21,
  });
  responses.set('/commands/templates?page=2&pageSize=20', {
    templates: [template('two')],
    page: 2,
    pageSize: 10,
    total: 21,
  });
  let root!: ReactTestRenderer;
  const me = { role: 'owner' } as Me;
  const unit = { id: 'one', protocol: 'teltonika', model: 'FMB' } as Unit;
  await act(async () => {
    root = create(
      <MemoryRouter>
        <UnitTemplates me={me} unit={unit} />
      </MemoryRouter>,
    );
  });
  await act(async () => {
    button(root, 'Next').props.onClick();
  });
  expect(paths.at(-1)).toContain('templates?page=2');
  expect(body(root)).toContain('Page 2 of 3');
  responses.set('/commands/templates?page=2&pageSize=20', {
    templates: [],
    page: 2,
    pageSize: 10,
    total: 10,
  });
  await act(async () => {
    root.update(
      <MemoryRouter>
        <UnitTemplates me={me} unit={unit} />
      </MemoryRouter>,
    );
  });
  expect(paths.at(-1)).toContain('templates?page=1');
  act(() => {
    root.unmount();
  });
});
