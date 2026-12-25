import { act, type ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import TestRenderer, { type ReactTestInstance } from 'react-test-renderer';
import { afterEach, expect, it, vi } from 'vitest';
import type { People, Settings, TimeOccurrences } from '@/api';
import { users } from '@/mock/fixtures/people';
import { clocks, occurrences } from '@/mock/handle/timeAlerts';

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
vi.stubGlobal('window', {
  matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
  clearTimeout,
  setTimeout,
});
const writes = vi.hoisted(() => ({ post: vi.fn(), put: vi.fn(), gap: false }));
const histories: TimeOccurrences[] = occurrences.map((row) => ({
  occurrences: [row],
  page: 1,
  pageSize: 50,
  total: 1,
}));
vi.mock('@/api', async (original) => ({
  ...(await original<typeof import('@/api')>()),
  api: { post: writes.post, put: writes.put },
  useLoad: (path: string) => ({
    data:
      path === '/time-alerts'
        ? { alerts: clocks }
        : path.startsWith('/time-alerts')
          ? histories[Number(!writes.gap)]
          : path === '/users'
            ? ({ users } as People)
            : ({ timezone: 'America/New_York' } as Settings),
    error: null,
    loading: false,
    reload: () => {},
  }),
}));

import { FlatHost } from '@/components/layout/ContentContext';
import { m } from '@/paraglide/messages.js';
import { TimeAlertHistory } from './TimeAlerts/history';
import { TimeAlertPanel } from './TimeAlerts/panel';

type Instance = TestRenderer.ReactTestRenderer;
const content = (node: ReactTestInstance): string =>
  node.children
    .map((child) => (typeof child === 'string' ? child : content(child as ReactTestInstance)))
    .join('');
async function render(view: ReactNode): Promise<Instance> {
  let shown!: Instance;
  await act(async () => {
    shown = TestRenderer.create(
      <MemoryRouter>
        <FlatHost value>{view}</FlatHost>
      </MemoryRouter>,
    );
  });
  return shown;
}
function button(shown: Instance, name: string) {
  const found = shown.root.findAllByType('button').find((one) => content(one) === name);
  if (!found) throw new Error(`No button: ${name}`);
  return found;
}
function save(shown: Instance) {
  return button(shown, m.common_button_save()).props.onClick();
}
const newPanel = (mayWrite = true) => (
  <TimeAlertPanel
    alert={null}
    people={users}
    settings={{ timezone: 'America/New_York' } as Settings}
    mayWrite={mayWrite}
    onSaved={() => {}}
    onClose={() => {}}
  />
);

afterEach(() => {
  writes.gap = false;
  writes.post.mockReset();
  writes.put.mockReset();
});

it('refuses an empty recipient set before sending a clock-only letter', async () => {
  const shown = await render(newPanel());
  await act(async () => save(shown));
  expect(writes.post).not.toHaveBeenCalled();
  expect(content(shown.root)).toContain(m.timealerts_error_recipients());
  await act(async () => shown.unmount());
});

it('saves the literal fixed letter with its explicit person and organization wall clock', async () => {
  writes.post.mockResolvedValue(clocks[0]);
  const shown = await render(newPanel());
  const grant = shown.root.findAllByType('input').find((one) => one.props.type === 'checkbox');
  await act(async () => grant?.props.onChange());
  const fields = shown.root
    .findAllByType('input')
    .filter((one) => one.type === 'input' && one.props.type !== 'checkbox');
  const [name, wall, subject] = fields;
  await act(async () => {
    name?.props.onChange({ currentTarget: { value: 'Office note' } });
    wall?.props.onChange({ currentTarget: { value: '08:45' } });
    subject?.props.onChange({ currentTarget: { value: 'Exact subject' } });
    shown.root
      .findByType('textarea')
      .props.onChange({ currentTarget: { value: 'Exact body; {unit} is a literal.' } });
  });
  expect(content(shown.root)).toContain('1 recipient selected');
  await act(async () => save(shown));
  expect(writes.post).toHaveBeenCalledWith('/time-alerts', {
    name: 'Office note',
    wallTime: '08:45',
    days: [1, 2, 3, 4, 5],
    recipientIds: ['u1'],
    subject: 'Exact subject',
    body: 'Exact body; {unit} is a literal.',
    enabled: true,
  });
  expect(writes.post.mock.calls[0]?.[1]).not.toHaveProperty('unitId');
  await act(async () => shown.unmount());
});

it('keeps the draft and the provider or mail-configuration refusal visible', async () => {
  writes.put.mockRejectedValue(new Error('Organization mail is not configured.'));
  const existing = clocks[0]!;
  const shown = await render(
    <TimeAlertPanel
      alert={existing}
      people={users}
      settings={{ timezone: 'America/New_York' } as Settings}
      mayWrite
      onSaved={() => {}}
      onClose={() => {}}
    />,
  );
  await act(async () => save(shown));
  expect(writes.put).toHaveBeenCalledWith(`/time-alerts/${existing.id}`, expect.any(Object));
  expect(content(shown.root)).toContain('Organization mail is not configured.');
  expect(shown.root.findByType('textarea').props.value).toBe(existing.body);
  await act(async () => shown.unmount());
});

it('disables read-only fields and does not offer a save', async () => {
  const shown = await render(newPanel(false));
  expect(shown.root.findAllByType('input').every((one) => one.props.disabled)).toBe(true);
  expect(button(shown, m.common_button_cancel()).props.disabled).not.toBe(true);
  expect(
    shown.root.findAllByType('button').some((one) => content(one) === m.common_button_save()),
  ).toBe(false);
  await act(async () => shown.unmount());
});

it('shows a partial snapshot and replaces only its row after retry', async () => {
  const row = occurrences[1]!;
  writes.post.mockResolvedValue({ ...row, status: 'sent', tries: 2 });
  const shown = await render(<TimeAlertHistory alertId="weekly-note" mayWrite />);
  expect(content(shown.root)).toContain('{unit} is literal text, not a measurement.');
  expect(content(shown.root)).toContain('Relay unavailable. Retry this recipient.');
  await act(async () => {
    await button(shown, m.timealerts_button_retry()).props.onClick();
  });
  expect(writes.post).toHaveBeenCalledWith(
    `/time-alerts/weekly-note/occurrences/${row.id}/retry`,
    {},
  );
  expect(content(shown.root)).toContain('2 delivery attempts');
  await act(async () => shown.unmount());
});

it('renders a DST gap as an exact wall without inventing a scheduled instant', async () => {
  writes.gap = true;
  const shown = await render(<TimeAlertHistory alertId="weekly-note" mayWrite={false} />);
  expect(content(shown.root)).toContain('2026-03-08 02:30');
  expect(content(shown.root)).toContain(m.timealerts_history_gap());
  expect(content(shown.root)).not.toContain(m.timealerts_button_retry());
  await act(async () => shown.unmount());
});
