// The unit picker and its saved outcomes are inspected without a browser or a real device.

import type { CommandTemplateRun, CommandTemplates } from '@routly/contract';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import type { Me, Unit } from '@/api';

const state = vi.hoisted(() => ({
  paths: [] as (string | null)[],
  useLoad: (path: string | null) => {
    state.paths.push(path);
    return { data, error: null, loading: false, reload: vi.fn() };
  },
}));
vi.mock('@/api', async (original) => {
  const actual = await original<typeof import('@/api')>();
  return { ...actual, useLoad: state.useLoad };
});
vi.mock('@/api/client', () => ({ useLoad: state.useLoad }));
vi.mock('@/components/ui/field/select', () => ({
  Select: ({ children, ...props }: React.ComponentProps<'select'>) => (
    <select {...props}>{children}</select>
  ),
}));
vi.mock('@/screens/settings/CommandTemplates/run', () => ({
  RunTemplate: () => null,
}));

import { RunResults } from '@/screens/settings/CommandTemplates/results';
import { UnitTemplates } from './templates';

const saved: CommandTemplates = {
  templates: [
    {
      id: 'template',
      name: 'Morning output',
      command: 'output.set',
      profile: 'FMB tracker',
      protocol: 'teltonika',
      properties: { index: 1, on: true },
      revision: 1,
      ownerId: 'owner',
      ownerName: 'Owner',
      createdBy: 'owner',
      createdByName: 'Owner',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    },
  ],
  total: 1,
  page: 1,
  pageSize: 50,
};
const run: CommandTemplateRun = {
  id: 'run',
  templateId: 'template',
  templateName: 'Morning output',
  templateRevision: 1,
  groupId: 'group',
  unitIds: ['wrong', 'failed'],
  actorId: 'owner',
  actorName: 'Owner',
  command: 'output.set',
  profile: 'FMB tracker',
  protocol: 'teltonika',
  properties: { index: 1, on: true },
  createdAt: '2026-01-01T00:00:00Z',
  targets: [
    {
      unitId: 'wrong',
      unitName: 'JT truck',
      protocol: 'jt808',
      compatible: false,
      commandId: null,
      state: null,
      reply: null,
      error: null,
      refusal: 'JT truck speaks jt808. No command was sent.',
    },
    {
      unitId: 'failed',
      unitName: 'Teltonika truck',
      protocol: 'teltonika',
      compatible: true,
      commandId: 'command',
      state: 'failed',
      reply: null,
      error: 'Terminal refused the output change.',
      refusal: null,
    },
  ],
};
let data: CommandTemplates | { runs: CommandTemplateRun[]; total: number } | null = null;

beforeEach(() => {
  state.paths.length = 0;
  data = null;
});

it('keeps a bounded saved-template picker on the unit Commands card', () => {
  data = saved;
  const html = renderToStaticMarkup(
    createElement(UnitTemplates, {
      unit: { id: 'unit', protocol: 'teltonika', model: 'FMB tracker' } as Unit,
      me: { role: 'owner' } as Me,
    }),
  );
  expect(state.paths[0]).toBe('/commands/templates?page=1&pageSize=20');
  expect(html).toContain('Morning output · output.set · teltonika');
  expect(html).toContain('Run template');
  expect(html).not.toContain('RunResults');
});

it('keeps templates after the first twenty reachable', () => {
  data = { ...saved, pageSize: 20, total: 21 };
  const html = renderToStaticMarkup(
    createElement(UnitTemplates, {
      unit: { id: 'unit', protocol: 'teltonika', model: 'FMB tracker' } as Unit,
      me: { role: 'owner' } as Me,
    }),
  );
  expect(state.paths[0]).toBe('/commands/templates?page=1&pageSize=20');
  expect(html).toContain('Next');
});

it('uses the server cap rather than the requested page size', () => {
  data = { ...saved, pageSize: 5, total: 6 };
  const html = renderToStaticMarkup(
    createElement(UnitTemplates, {
      unit: { id: 'unit', protocol: 'teltonika', model: 'FMB tracker' } as Unit,
      me: { role: 'owner' } as Me,
    }),
  );
  expect(state.paths[0]).toBe('/commands/templates?page=1&pageSize=20');
  expect(html).toContain('Next');
});

it('loads a submission by its own id, not just the latest list answer', () => {
  data = { runs: [run], total: 2 };
  const html = renderToStaticMarkup(createElement(RunResults, { run, initiallyOpen: true }));
  expect(state.paths).toContain('/commands/templates/results?runId=run&page=1&pageSize=50');
  expect(html).toContain('aria-expanded="true"');
  expect(html).toContain('No command was sent');
  expect(html).toContain('Terminal refused the output change.');
  expect(html).toContain('Hide outcomes');
});
