import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  act,
  create,
  type ReactTestRenderer,
  type ReactTestRendererNode,
} from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api/client';
import type { Dashboard, RanScreen } from '@/api/schema';
import More from '../../app/(app)/(more)/more/index';
import { DashboardDetail } from './Dashboard';
import Dashboards from './Dashboards';

vi.hoisted(() => Object.assign(globalThis, { __DEV__: false }));
const probe = vi.hoisted(() => ({
  allowed: ['report.run'],
  fails: new Map<string, Error>(),
  saved: undefined as Dashboard['definition']['parameters'] | undefined,
  ran: undefined as RanScreen | undefined,
  requests: [] as { method: string; path: string; body?: unknown }[],
  rows: [] as { title?: string; subtitle?: string; onPress?: () => void; selected?: boolean }[],
  fields: [] as { label?: string; value: string; onChangeText: (next: string) => void }[],
  segments: [] as { label?: string; chosen: string; onChoose: (value: string) => void }[],
  buttons: [] as { label: string; onPress?: () => void }[],
  pushes: [] as unknown[],
  lost: vi.fn(),
}));

vi.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: () => ({ remove: vi.fn() }) },
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  ScrollView: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Text: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));
vi.mock('@/theme', () => ({
  GUTTER: 16,
  SPACE: { xs: 2, sm: 4, md: 8, xl: 16 },
  useTheme: () => ({ c: { border: '#ddd' } }),
}));
vi.mock('@/api/session', () => ({
  useSession: () => ({
    base: 'https://fleet.test',
    lost: probe.lost,
    measurement: { speed: 'kmh', distance: 'km', volume: 'l', temperature: 'c' },
    readerTimezone: 'UTC',
  }),
}));
vi.mock('@/api/access', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/access')>();
  return {
    ...actual,
    useAccess: () => ({
      loading: false,
      error: null,
      answer: { role: 'viewer', actions: probe.allowed, allowed: probe.allowed },
      can: (action: string) => probe.allowed.includes(action),
      reload: vi.fn(),
    }),
  };
});
vi.mock('@/flows/go', () => ({ go: (href: unknown) => () => probe.pushes.push(href) }));
vi.mock('@/lib/feel', () => ({ feel: { select: vi.fn(), done: vi.fn(), refused: vi.fn() } }));
vi.mock('@/lib/readerTime', () => ({ dayStamp: () => '2026-07-31' }));
vi.mock('expo-router', () => ({ Stack: { Screen: () => null }, useFocusEffect: vi.fn() }));
vi.mock('@/navigation/RecordMissing', () => ({
  RecordMissing: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/ui', () => {
  const box = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    Page: box,
    Inset: box,
    Group: box,
    Card: box,
    Empty: box,
    Busy: ({ label }: { label?: string }) => <span>{label}</span>,
    Txt: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
    Refusal: ({ children }: { children?: ReactNode }) => <div role="alert">{children}</div>,
    unitTitle: (unit: { name: string }) => unit.name,
    ListRow: (props: {
      title?: string;
      subtitle?: string;
      onPress?: () => void;
      selected?: boolean;
    }) => {
      probe.rows.push(props);
      const label = [props.title, props.subtitle].filter(Boolean).join(' ');
      return <button type="button">{label}</button>;
    },
    Button: (props: { label: string; onPress?: () => void }) => {
      probe.buttons.push(props);
      return <button type="button">{props.label}</button>;
    },
    Field: (props: { label?: string; value: string; onChangeText: (next: string) => void }) => {
      probe.fields.push(props);
      return <input />;
    },
    Segments: (props: { label?: string; chosen: string; onChoose: (value: string) => void }) => {
      probe.segments.push(props);
      return <span />;
    },
  };
});

const fetched = vi.fn<typeof fetch>();
const dashboard = (): Dashboard => ({
  id: 'board1',
  name: 'Fleet overview',
  visibility: 'private',
  createdBy: 'author1',
  createdByName: 'Ash',
  version: 1,
  createdAt: '2026-07-01T00:00:00Z',
  updatedAt: '2026-07-30T12:00:00Z',
  definition: {
    parameters: probe.saved ?? { range: '7d' },
    cards: [
      {
        key: 'failed',
        w: 6,
        h: 2,
        x: 0,
        y: 0,
        config: {
          data: 'report',
          reportId: 'rep1',
          title: 'Card refused',
          fields: [],
          only: {},
          show: 'table',
        },
      },
      {
        key: 'map',
        w: 6,
        h: 2,
        x: 6,
        y: 3,
        config: {
          data: 'map',
          title: 'Live vehicles',
          show: 'map',
          fields: [],
          only: { unitId: ['u1'] },
        },
      },
      {
        key: 'done',
        w: 12,
        h: 1,
        x: 0,
        y: 6,
        config: {
          data: 'report',
          reportId: 'rep2',
          title: 'Trips & activity',
          fields: [],
          only: {},
          show: 'table',
        },
      },
      {
        key: 'video',
        w: 4,
        h: 1,
        x: 0,
        y: 9,
        config: {
          data: 'video',
          title: 'Video wall',
          show: 'live',
          fields: [],
          only: { unitId: ['u1'] },
        },
      },
      {
        key: 'list',
        w: 4,
        h: 1,
        x: 4,
        y: 12,
        config: {
          data: 'units',
          title: 'Fleet list',
          show: 'list',
          fields: [],
          only: { unitId: ['u1'] },
        },
      },
    ],
  },
});

beforeEach(() => {
  probe.allowed = ['report.run'];
  probe.fails.clear();
  probe.saved = undefined;
  probe.ran = undefined;
  for (const list of [
    probe.requests,
    probe.rows,
    probe.fields,
    probe.segments,
    probe.buttons,
    probe.pushes,
  ])
    list.length = 0;
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('fetch', fetched);
  fetched.mockImplementation(async (input, init) => {
    const path = new URL(String(input)).pathname;
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    probe.requests.push({ method, path, body });
    const failed = probe.fails.get(path);
    if (failed) throw failed;
    if (path === '/v1/dashboards') {
      const { definition: _definition, ...summary } = dashboard();
      return Response.json({ dashboards: [summary] });
    }
    if (path === '/v1/dashboards/board1') return Response.json(dashboard());
    if (path === '/v1/dashboards/board1/run')
      return Response.json(
        probe.ran ?? {
          widgets: [
            {
              id: 'failed',
              title: 'Card refused',
              view: { kind: 'table' },
              error: 'This card is outside your units.',
            },
            {
              id: 'done',
              title: 'Trips & activity',
              view: { kind: 'table' },
              rowsTotal: 12,
              answer: {
                columns: [{ key: 'unit', label: 'Unit' }],
                rows: [{ unit: 'Van A' }],
                totals: null,
                ranAt: '2026-07-31T12:00:00Z',
                credits: [],
              },
            },
          ],
        },
      );
    if (path === '/v1/vehicles')
      return Response.json({
        vehicles: [
          {
            id: 'u1',
            name: 'Van A',
            ident: 'van-a',
            plate: 'VAN-1',
            groupIds: ['g1'],
            status: 'offline',
          },
        ],
      });
    if (path === '/v1/unit-groups')
      return Response.json({
        groups: [
          { id: 'g1', name: 'North group', unitIds: ['u1'], createdAt: '2026-01-01T00:00:00Z' },
        ],
      });
    throw new Error(`Unexpected request: ${method} ${path}`);
  });
});

afterEach(() => {
  fetched.mockReset();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const settle = async () => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
};
const last = <T,>(items: T[]): T | undefined => items.at(-1);
const choose = async (label: string, value: string) => {
  await act(async () => {
    last(probe.segments.filter((item) => item.label === label))?.onChoose(value);
  });
};
const enter = async (label: string, value: string) => {
  await act(async () => {
    last(probe.fields.filter((item) => item.label === label))?.onChangeText(value);
  });
};
const press = async (label: string) => {
  await act(async () => {
    last(probe.buttons.filter((item) => item.label === label))?.onPress?.();
  });
  await settle();
};
const content = (tree: ReactTestRenderer): string => {
  const text = (node: ReactTestRendererNode): string => {
    if (typeof node === 'string') return node;
    if (Array.isArray(node)) return node.map(text).join('');
    return node.children?.map(text).join('') ?? '';
  };
  return tree.toJSON() === null ? '' : text(tree.toJSON() as ReactTestRendererNode);
};
const row = (title: string) => last(probe.rows.filter((item) => item.title === title));

describe('dashboard catalogue, parameters and answers', () => {
  it('gates More and the detail with report.run, without issuing a dashboard request', () => {
    expect(renderToStaticMarkup(<More />)).toContain('Dashboards');
    probe.allowed = [];
    expect(renderToStaticMarkup(<More />)).not.toContain('Dashboards');
    expect(renderToStaticMarkup(<DashboardDetail id="board1" />)).toContain('report.run');
    expect(fetched).not.toHaveBeenCalled();
  });

  it('logs only reads and a saved run, and keeps each card readable in stored order', async () => {
    let tree!: ReactTestRenderer;
    await act(async () => {
      tree = create(<DashboardDetail id="board1" />);
    });
    await settle();
    expect(row('Van A')?.title).toBe('Van A');
    await act(async () => {
      row('Van A')?.onPress?.();
    });
    await act(async () => {
      row('North group')?.onPress?.();
    });
    await choose('Named dashboard range', '30d');
    await choose('Dashboard time grouping', 'month');
    await choose('Dashboard comparison', 'previous');
    await press('Run dashboard');
    const shown = content(tree);
    expect(shown).toContain('This card is outside your units.');
    for (const title of [
      'Live vehicles',
      'Trips & activity',
      'Video wall',
      'Fleet list',
      'Showing 1 of 12 rows',
    ]) {
      expect(shown).toContain(title);
    }
    expect(shown.indexOf('Card refused')).toBeLessThan(shown.indexOf('Live vehicles'));
    expect(shown.indexOf('Live vehicles')).toBeLessThan(shown.indexOf('Trips & activity'));
    expect(shown.indexOf('Trips & activity')).toBeLessThan(shown.indexOf('Video wall'));
    expect(shown.indexOf('Video wall')).toBeLessThan(shown.indexOf('Fleet list'));
    expect(shown).toContain('console');
    expect(probe.requests).toEqual([
      { method: 'GET', path: '/v1/dashboards/board1', body: undefined },
      { method: 'GET', path: '/v1/vehicles', body: undefined },
      { method: 'GET', path: '/v1/unit-groups', body: undefined },
      {
        method: 'POST',
        path: '/v1/dashboards/board1/run',
        body: {
          range: '30d',
          unitIds: ['u1'],
          groupIds: ['g1'],
          groupBy: 'month',
          compare: 'previous',
        },
      },
    ]);
    expect(
      probe.requests.every(
        (request) => !request.body || !Object.hasOwn(request.body, 'definition'),
      ),
    ).toBe(true);
    console.info('Dashboard request log: reads and saved run only', probe.requests);
  });

  it('retains custom periods and comparison dates after a 400', async () => {
    probe.fails.set(
      '/v1/dashboards/board1/run',
      new ApiError(400, 'The comparison ends before it starts.'),
    );
    let tree!: ReactTestRenderer;
    await act(async () => {
      tree = create(<DashboardDetail id="board1" />);
    });
    await settle();
    await choose('Dashboard period', 'custom');
    await enter('From day', '2026-01-01');
    await enter('To day', '2026-01-31');
    await choose('Dashboard comparison', 'custom');
    await enter('Comparison from', '2025-01-01');
    await enter('Comparison to', '2025-01-31');
    await press('Run dashboard');
    expect(content(tree)).toContain('The comparison ends before it starts.');
    for (const [label, value] of [
      ['From day', '2026-01-01'],
      ['To day', '2026-01-31'],
      ['Comparison from', '2025-01-01'],
      ['Comparison to', '2025-01-31'],
    ])
      expect(last(probe.fields.filter((field) => field.label === label))?.value).toBe(value);
    expect(last(probe.segments.filter((item) => item.label === 'Dashboard period'))?.chosen).toBe(
      'custom',
    );
  });

  it('distinguishes offline reads from a truthful 404', async () => {
    probe.fails.set('/v1/dashboards', new Error('offline'));
    let list!: ReactTestRenderer;
    await act(async () => {
      list = create(<Dashboards />);
    });
    await settle();
    expect(probe.requests).toEqual([{ method: 'GET', path: '/v1/dashboards', body: undefined }]);
    await act(async () => {
      await vi.waitFor(() => expect(probe.requests).toHaveLength(3), {
        timeout: 1_500,
        interval: 20,
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(content(list)).toContain('The install could not be reached');
    await act(async () => {
      list.unmount();
    });
    probe.fails.delete('/v1/dashboards');
    probe.fails.set('/v1/dashboards/missing', new ApiError(404, 'No dashboard'));
    let missing!: ReactTestRenderer;
    await act(async () => {
      missing = create(<DashboardDetail id="missing" />);
    });
    await settle();
    expect(content(missing)).toContain('This dashboard is no longer available.');
    expect(probe.buttons.some((button) => button.label === 'Run dashboard')).toBe(false);
  });

  it('keeps no data separate from no cards and retains a unit selection', async () => {
    probe.ran = {
      widgets: [
        {
          id: 'done',
          title: 'Empty table',
          view: { kind: 'table' },
          answer: {
            columns: [],
            rows: [],
            totals: null,
            ranAt: '2026-07-31T12:00:00Z',
            credits: [],
          },
        },
      ],
    };
    let tree!: ReactTestRenderer;
    await act(async () => {
      tree = create(<DashboardDetail id="board1" />);
    });
    await settle();
    await act(async () => {
      row('Van A')?.onPress?.();
    });
    await press('Run dashboard');
    expect(content(tree)).toContain('No rows in this period.');
    expect(content(tree)).not.toContain('This dashboard has no cards.');
    expect(row('Van A')?.selected).toBe(true);
  });
});

it('lists names, authors and privacy through the owned detail link', async () => {
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = create(<Dashboards />);
  });
  await settle();
  expect(row('Fleet overview')?.subtitle).toBe('Ash · Private');
  await act(async () => {
    row('Fleet overview')?.onPress?.();
  });
  expect(probe.pushes).toContainEqual({
    pathname: '/more/dashboard/[id]',
    params: { id: 'board1' },
  });
  expect(probe.requests).toEqual([{ method: 'GET', path: '/v1/dashboards', body: undefined }]);
  await act(async () => {
    tree.unmount();
  });
});
