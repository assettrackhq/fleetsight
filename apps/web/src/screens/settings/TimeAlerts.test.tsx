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
const writes = vi.hoisted(() => ({
  post: vi.fn(),
  put: vi.fn(),
  gap: false,
  history: null as null | {
    data: TimeOccurrences | null;
    error: string | null;
    reload: () => void;
  },
  paths: [] as string[],
}));
const histories: TimeOccurrences[] = occurrences.map((row) => ({
  occurrences: [row],
  page: 1,
  pageSize: 50,
  total: 1,
}));
vi.mock('@/api', async (original) => ({
  ...(await original<typeof import('@/api')>()),
  api: { post: writes.post, put: writes.put },
  useLoad: (path: string) => {
    writes.paths.push(path);
    if (writes.history && path !== '/time-alerts' && path.startsWith('/time-alerts')) {
      return { ...writes.history, loading: false };
    }
    return {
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
    };
  },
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
async function refresh(shown: Instance, view: ReactNode): Promise<void> {
  await act(async () => {
    shown.update(
      <MemoryRouter>
        <FlatHost value>{view}</FlatHost>
      </MemoryRouter>,
    );
  });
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
  writes.history = null;
  writes.paths = [];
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
  let saved: (typeof clocks)[number] | null = null;
  writes.post.mockResolvedValue({
    ...clocks[0]!,
    subject: 'A later subject',
    body: 'A later letter',
  });
  const shown = await render(
    <TimeAlertPanel
      alert={null}
      people={users}
      settings={{ timezone: 'America/New_York' } as Settings}
      mayWrite
      onSaved={(one) => {
        saved = one;
      }}
      onClose={() => {}}
    />,
  );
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
  await refresh(
    shown,
    <TimeAlertPanel
      key={(saved as (typeof clocks)[number] | null)?.id ?? 'new'}
      alert={saved}
      people={users}
      settings={{ timezone: 'America/New_York' } as Settings}
      mayWrite
      onSaved={() => {}}
      onClose={() => {}}
    />,
  );
  expect(shown.root.findByType('textarea').props.value).toBe('A later letter');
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

it('consumes only the requested history page and retries a failed load in place', async () => {
  const reload = vi.fn();
  const first = occurrences[0]!;
  const second = occurrences[1]!;
  writes.history = {
    data: { occurrences: [first], total: 2, page: 1, pageSize: 50 },
    error: null,
    reload,
  };
  const shown = await render(<TimeAlertHistory alertId={null} mayWrite={false} />);
  await act(async () => button(shown, m.timealerts_button_load_more()).props.onClick());
  expect(shown.root.findAllByType('article')).toHaveLength(1);
  writes.history = {
    data: { occurrences: [first, second], total: 2, page: 2, pageSize: 50 },
    error: null,
    reload,
  };
  await refresh(shown, <TimeAlertHistory alertId={null} mayWrite={false} />);
  expect(shown.root.findAllByType('article')).toHaveLength(2);
  writes.history = { data: null, error: 'History unavailable.', reload };
  await refresh(shown, <TimeAlertHistory alertId={null} mayWrite={false} />);
  expect(content(shown.root)).toContain('History unavailable.');
  writes.paths = [];
  await act(async () => button(shown, m.timealerts_button_load_more()).props.onClick());
  expect(reload).toHaveBeenCalledTimes(1);
  // The mocked reload does not call useLoad again: importantly, retry did not advance the page.
  expect(writes.paths).toEqual([]);
  await act(async () => shown.unmount());
});

it('retries a failed later page when retained data belongs to page one', async () => {
  const reload = vi.fn();
  const data: TimeOccurrences = {
    occurrences: [occurrences[0]!],
    total: 2,
    page: 1,
    pageSize: 50,
  };
  writes.history = { data, error: null, reload };
  const shown = await render(<TimeAlertHistory alertId={null} mayWrite={false} />);
  await act(async () => button(shown, m.timealerts_button_load_more()).props.onClick());
  writes.history = { data, error: 'History unavailable.', reload };
  await refresh(shown, <TimeAlertHistory alertId={null} mayWrite={false} />);
  const retry = button(shown, m.timealerts_button_load_more());
  expect(shown.root.findAllByType('article')).toHaveLength(1);
  expect(retry.props.disabled).not.toBe(true);
  writes.paths = [];
  await act(async () => retry.props.onClick());
  expect(reload).toHaveBeenCalledTimes(1);
  expect(writes.paths).toEqual([]);
  await act(async () => shown.unmount());
});

it('does not describe an unknown organization zone as UTC', async () => {
  const shown = await render(
    <TimeAlertPanel
      alert={null}
      people={users}
      settings={null}
      mayWrite
      onSaved={() => {}}
      onClose={() => {}}
    />,
  );
  expect(content(shown.root)).not.toContain('UTC');
  expect(content(shown.root)).toContain(m.timealerts_field_zone_loading());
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
