import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api/client';
import type { ReportResult, SavedReport, Unit, UnitGroup } from '@/api/schema';
import More from '../../app/(app)/(more)/more/index';
import { reportsHref } from './nav';
import { ReportDetail } from './Report';
import Reports from './Reports';

vi.hoisted(() => Object.assign(globalThis, { __DEV__: false }));

const probe = vi.hoisted(() => ({
  allowed: [] as string[],
  rows: [] as Array<{
    title?: string;
    subtitle?: string;
    onPress?: () => void;
    selected?: boolean;
  }>,
  segments: [] as Array<{ label?: string; chosen: string; onChoose: (v: string) => void }>,
  buttons: [] as Array<{ label: string; onPress?: () => void }>,
  pushes: [] as unknown[],
  refusals: [] as ReactNode[],
  load: vi.fn(),
  realSaved: false,
  lost: vi.fn(),
  handoff: vi.fn(),
  write: vi.fn(),
  remove: vi.fn(),
}));

vi.mock('expo-file-system', () => ({
  Directory: class {},
  File: class {},
  Paths: { cache: 'file:///cache' },
}));
vi.mock('expo-sharing', () => ({ isAvailableAsync: vi.fn(), shareAsync: vi.fn() }));
vi.mock('@/media/handoff', () => ({
  createHandoffFile: () => ({
    uri: 'file:///cache/routly-shared/routly-1-1.csv',
    write: probe.write,
  }),
  handoffFile: probe.handoff,
  removeHandoffFile: probe.remove,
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
vi.mock('@/api/hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/hooks')>();
  return {
    ...actual,
    useLoad: (path: string) =>
      probe.realSaved && path === '/v1/reports/saved'
        ? // The integration case chooses its transport before mounting; it never changes in place.
          // biome-ignore lint/correctness/useHookAtTopLevel: mocked reads have no hooks to preserve
          actual.useLoad('/v1/reports/saved')
        : probe.load(path),
  };
});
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
vi.mock('@/api/session', () => ({
  useSession: () => ({
    base: 'https://fleet.test',
    lost: probe.lost,
    measurement: { speed: 'kmh', distance: 'km', volume: 'l', temperature: 'c' },
    readerTimezone: 'UTC',
  }),
}));
vi.mock('@/flows/go', () => ({
  go: (href: unknown) => () => probe.pushes.push(href),
}));
vi.mock('@/lib/feel', () => ({ feel: { select: vi.fn(), done: vi.fn(), refused: vi.fn() } }));
vi.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useFocusEffect: vi.fn(),
  useCanGoBack: () => false,
  router: {
    push: (href: unknown) => probe.pushes.push(href),
    replace: (href: unknown) => probe.pushes.push(href),
  },
}));
vi.mock('@/ui', () => {
  const box = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    Page: box,
    Inset: box,
    Group: ({ title, children }: { title?: string; children?: ReactNode }) => (
      <section>
        {title}
        {children}
      </section>
    ),
    Card: box,
    Refusal: ({ children }: { children?: ReactNode }) => {
      probe.refusals.push(children);
      return <div role="alert">{children}</div>;
    },
    Empty: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
    Busy: ({ label }: { label?: string }) => <span>{label}</span>,
    Txt: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
    Bars: () => <div data-bars />,
    ListRow: (props: {
      title?: string;
      subtitle?: string;
      onPress?: () => void;
      selected?: boolean;
    }) => {
      probe.rows.push(props);
      return (
        <button type="button" onClick={props.onPress} data-selected={props.selected}>
          {props.title}
          {props.subtitle ? ` ${props.subtitle}` : ''}
        </button>
      );
    },
    Button: (props: { label: string; onPress?: () => void }) => {
      probe.buttons.push(props);
      return <button type="button">{props.label}</button>;
    },
    Segments: (props: { label?: string; chosen: string; onChoose: (value: string) => void }) => {
      probe.segments.push(props);
      return <div data-chosen={props.chosen} />;
    },
    unitTitle: (unit: { name: string }) => unit.name,
  };
});

const REPORT: SavedReport = {
  id: 'r1',
  name: 'Weekly distance',
  lastRunAt: null,
  spec: { source: 'units' },
};
const RAN_REPORT: SavedReport = {
  ...REPORT,
  id: 'r2',
  name: 'Fuel used',
  lastRunAt: '2026-12-24T09:00:00.000Z',
};
const UNIT = { id: 'u1', name: 'Van 1', plate: 'CI-1' } as Unit;
const GROUP: UnitGroup = {
  id: 'g1',
  name: 'Depot',
  unitIds: ['u1'],
  createdAt: '2026-01-01T00:00:00.000Z',
};
const RESULT: ReportResult = {
  columns: [{ key: 'unit', label: 'Unit', shape: 'text' }],
  rows: [{ unit: 'Van 1' }],
  totals: null,
  ranAt: '2026-12-25T09:00:00.000Z',
  credits: [],
};

const read = (data: unknown) => ({
  data,
  error: null,
  cause: null,
  loading: false,
  pending: false,
  reload: vi.fn(),
});

const fetched = vi.fn<typeof fetch>();

beforeEach(() => {
  probe.allowed = ['report.run'];
  probe.rows.length = 0;
  probe.segments.length = 0;
  probe.buttons.length = 0;
  probe.pushes.length = 0;
  probe.refusals.length = 0;
  probe.realSaved = false;
  vi.clearAllMocks();
  probe.handoff.mockResolvedValue(undefined);
  probe.write.mockResolvedValue(undefined);
  probe.load.mockImplementation((path: string) => {
    if (path === '/v1/reports/saved') return read({ reports: [REPORT, RAN_REPORT] });
    if (path === '/v1/vehicles') return read({ vehicles: [UNIT] });
    if (path === '/v1/unit-groups') return read({ groups: [GROUP] });
    return read(null);
  });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('fetch', fetched);
});

afterEach(() => {
  fetched.mockReset();
  vi.unstubAllGlobals();
});

const pressWhen = async (label: string) => {
  await act(async () => {
    probe.buttons
      .filter((button) => button.label === label)
      .at(-1)
      ?.onPress?.();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
};

describe('reports catalogue', () => {
  it('lists saved reports with name and last run and opens the chosen report', () => {
    const markup = renderToStaticMarkup(<Reports />);
    expect(markup).toContain('Weekly distance');
    expect(markup).toContain('Not run yet');
    expect(markup).toContain('Fuel used');
    expect(markup).toContain('Last run');
    probe.rows.find((row) => row.title === 'Weekly distance')?.onPress?.();
    expect(probe.pushes).toContainEqual({ pathname: '/more/report/[id]', params: { id: 'r1' } });
    expect(probe.load).toHaveBeenCalledWith('/v1/reports/saved');
  });

  it('offers Reports in More without removing any existing entry', () => {
    probe.allowed = ['report.run', 'tacho.read'];
    probe.rows.length = 0;
    probe.pushes.length = 0;
    renderToStaticMarkup(<More />);
    const titles = probe.rows.map((row) => row.title);
    expect(titles).toEqual([
      'Sensor templates',
      'Search records',
      'Zones',
      'Drivers',
      'Tachograph',
      'Dashboards',
      'Reports',
      'Account',
      'Help & About',
    ]);
    probe.rows.find((row) => row.title === 'Dashboards')?.onPress?.();
    expect(probe.pushes).toContainEqual({ pathname: '/more/dashboards' });
    probe.rows.find((row) => row.title === 'Reports')?.onPress?.();
    expect(probe.pushes).toContainEqual({ pathname: '/more/reports' });
  });

  it('shows empty, offline and refused catalogue states', () => {
    probe.load.mockReturnValue(read({ reports: [] }));
    expect(renderToStaticMarkup(<Reports />)).toContain('no saved reports');
    probe.load.mockReturnValue({
      ...read(null),
      error: 'Could not read',
      cause: new Error('offline'),
    });
    expect(renderToStaticMarkup(<Reports />)).toContain('The install could not be reached');
    probe.load.mockReturnValue({
      ...read(null),
      error: 'not allowed: report.run',
      cause: new ApiError(403, 'not allowed: report.run'),
    });
    expect(renderToStaticMarkup(<Reports />)).toContain('Your role does not allow this record.');
  });
});

describe('report detail controls and refusals', () => {
  it('hides every run control without report.run and explains the refusal', () => {
    probe.allowed = [];
    const markup = renderToStaticMarkup(<ReportDetail id="r1" />);
    expect(markup).toContain('This screen needs report.run');
    expect(markup).not.toContain('Run report');
    expect(markup).not.toContain('Export CSV');
    expect(markup).not.toContain('Export Markdown');
    expect(fetched).not.toHaveBeenCalled();
  });

  it('shows the real server 403 text on a direct run refusal', async () => {
    probe.allowed = ['report.run'];
    fetched.mockResolvedValueOnce(
      Response.json({ error: 'not allowed: report.run' }, { status: 403 }),
    );
    let tree!: ReactTestRenderer;
    await act(async () => {
      tree = create(<ReportDetail id="r1" />);
    });
    probe.refusals.length = 0;
    await pressWhen('Run report');
    expect(fetched).toHaveBeenCalledOnce();
    expect(probe.refusals.flat().join(' ')).toContain('Not allowed: report.run');
    const [url, init] = fetched.mock.calls[0] ?? [];
    expect(String(url)).toBe('https://fleet.test/v1/reports/run?format=json');
    expect(init?.method).toBe('POST');
    expect(probe.lost).not.toHaveBeenCalled();
    expect(tree).toBeTruthy();
  });

  it('keeps chosen period, unit and group after a real 400 and shows the server text', async () => {
    let tree!: ReactTestRenderer;
    await act(async () => {
      tree = create(<ReportDetail id="r1" />);
    });
    const press = (title: string) =>
      probe.rows
        .filter((row) => row.title === title)
        .at(-1)
        ?.onPress?.();
    await act(async () => press('Van 1'));
    await act(async () => press('Depot'));
    await act(async () => {
      probe.segments.at(-1)?.onChoose('today');
    });
    expect(probe.segments.at(-1)?.chosen).toBe('today');
    expect(probe.rows.filter((row) => row.title === 'Van 1').at(-1)?.selected).toBe(true);
    expect(probe.rows.filter((row) => row.title === 'Depot').at(-1)?.selected).toBe(true);

    probe.refusals.length = 0;
    fetched.mockResolvedValueOnce(Response.json({ error: 'to is before from' }, { status: 400 }));
    await pressWhen('Run report');
    expect(fetched).toHaveBeenCalledOnce();
    expect(probe.refusals.flat().join(' ')).toContain('To is before from');
    const [url, init] = fetched.mock.calls[0] ?? [];
    expect(String(url)).toBe('https://fleet.test/v1/reports/run?format=json');
    expect(init?.method).toBe('POST');
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(['from', 'groupIds', 'reportId', 'to', 'unitIds']);
    expect(body).not.toHaveProperty('spec');
    expect(body.reportId).toBe('r1');
    expect(body.unitIds).toEqual(['u1']);
    expect(body.groupIds).toEqual(['g1']);
    // The chosen parameters are still held after the refusal.
    expect(probe.segments.at(-1)?.chosen).toBe('today');
    expect(probe.rows.filter((row) => row.title === 'Van 1').at(-1)?.selected).toBe(true);
    expect(probe.rows.filter((row) => row.title === 'Depot').at(-1)?.selected).toBe(true);

    probe.refusals.length = 0;
    fetched.mockResolvedValueOnce(Response.json(RESULT, { status: 200 }));
    await pressWhen('Run report');
    expect(fetched).toHaveBeenCalledTimes(2);
    const retried = JSON.parse(String(fetched.mock.calls[1]?.[1]?.body)) as Record<string, unknown>;
    expect(retried).toEqual(body);
    expect(
      fetched.mock.calls.every(([called]) =>
        String(called).startsWith('https://fleet.test/v1/reports/run'),
      ),
    ).toBe(true);
    expect(tree).toBeTruthy();
  });

  it('shows neutral handoff wording after the sheet resolves and never claims a share', async () => {
    fetched.mockResolvedValueOnce(
      new Response('unit,km\n', {
        status: 200,
        headers: {
          'content-disposition': 'attachment; filename="report.csv"',
          'content-length': '8',
        },
      }),
    );
    let tree!: ReactTestRenderer;
    await act(async () => {
      tree = create(<ReportDetail id="r1" />);
    });
    await pressWhen('Export CSV');
    expect(fetched).toHaveBeenCalledOnce();
    expect(probe.write).toHaveBeenCalledOnce();
    expect(probe.handoff).toHaveBeenCalledOnce();
    const markup = JSON.stringify(tree.toJSON());
    expect(markup).toContain('Handed report.csv to the system sheet');
    expect(markup).not.toContain('Shared report.csv');
    expect(probe.remove).not.toHaveBeenCalled();
  });

  it('keeps the earlier result dates visible when the next period is not run yet', async () => {
    fetched.mockResolvedValueOnce(Response.json(RESULT, { status: 200 }));
    let tree!: ReactTestRenderer;
    await act(async () => {
      tree = create(<ReportDetail id="r1" />);
    });
    await pressWhen('Run report');
    expect(fetched).toHaveBeenCalledOnce();
    const first = JSON.parse(String(fetched.mock.calls[0]?.[1]?.body)) as {
      from: string;
      to: string;
    };
    const beforeChange = JSON.stringify(tree.toJSON());
    expect(beforeChange).toContain('Van 1');
    expect(probe.rows.findLast((row) => row.subtitle === REPORT.name)?.title).toBe(
      `${first.from} to ${first.to}`,
    );

    await act(async () => {
      probe.segments.at(-1)?.onChoose('today');
    });
    expect(probe.segments.at(-1)?.chosen).toBe('today');
    expect(fetched).toHaveBeenCalledOnce();
    expect(probe.rows.findLast((row) => row.subtitle === REPORT.name)?.title).toBe(
      `${first.to} to ${first.to}`,
    );
    const nextPeriod = JSON.stringify(tree.toJSON());
    expect(nextPeriod).toContain('Van 1');
    expect(nextPeriod).toContain(`Results for ${first.from} to ${first.to}`);
    expect(nextPeriod).not.toContain(`Results for ${first.to} to ${first.to}`);

    const next: ReportResult = {
      ...RESULT,
      rows: [{ unit: 'Van 2' }],
      ranAt: '2026-12-25T10:00:00.000Z',
    };
    fetched.mockResolvedValueOnce(Response.json(next, { status: 200 }));
    await pressWhen('Run report');
    expect(fetched).toHaveBeenCalledTimes(2);
    expect(JSON.parse(String(fetched.mock.calls[1]?.[1]?.body)).from).toBe(first.to);
    const afterRun = JSON.stringify(tree.toJSON());
    expect(afterRun).toContain('Van 2');
    expect(afterRun.slice(afterRun.indexOf('Results for'))).not.toContain('Van 1');
    expect(afterRun).toContain(`Results for ${first.to} to ${first.to}`);
  });

  it('keeps a completed result through a saved-list refresh failure and allows a retry', async () => {
    probe.realSaved = true;
    const secret = 'driver /srv/private/report.sql';
    let savedReads = 0;
    fetched.mockImplementation(async (input) => {
      const url = String(input);
      if (url === 'https://fleet.test/v1/reports/saved') {
        savedReads += 1;
        return savedReads === 2
          ? Response.json({ error: secret }, { status: 400 })
          : Response.json({ reports: [REPORT, RAN_REPORT] });
      }
      if (url === 'https://fleet.test/v1/reports/run?format=json') {
        return Response.json(savedReads === 1 ? RESULT : { ...RESULT, rows: [{ unit: 'Van 2' }] });
      }
      throw new Error(`Unexpected request: ${url}`);
    });
    let tree!: ReactTestRenderer;
    await act(async () => {
      tree = create(<ReportDetail id="r1" />);
    });

    await act(async () => {
      probe.rows.findLast((row) => row.title === 'Van 1')?.onPress?.();
    });
    await act(async () => {
      probe.segments.at(-1)?.onChoose('today');
    });
    await pressWhen('Run report');
    expect(fetched).toHaveBeenCalledTimes(3);
    expect(fetched.mock.calls.map(([url]) => String(url))).toEqual([
      'https://fleet.test/v1/reports/saved',
      'https://fleet.test/v1/reports/run?format=json',
      'https://fleet.test/v1/reports/saved',
    ]);
    const sent = JSON.parse(String(fetched.mock.calls[1]?.[1]?.body)) as {
      from: string;
      to: string;
      unitIds: string[];
    };
    const failedRefresh = JSON.stringify(tree.toJSON());
    expect(failedRefresh).toContain(REPORT.name);
    expect(failedRefresh).toContain(`Results for ${sent.from} to ${sent.to}`);
    expect(failedRefresh).toContain('Van 1');
    expect(failedRefresh).toContain('The install could not be reached. Try again.');
    expect(failedRefresh).not.toContain(secret);
    expect(failedRefresh).not.toContain('The saved report could not be read.');
    expect(sent.unitIds).toEqual(['u1']);
    expect(probe.rows.findLast((row) => row.title === 'Van 1')?.selected).toBe(true);
    expect(probe.segments.at(-1)?.chosen).toBe('today');

    await pressWhen('Run report');
    expect(fetched).toHaveBeenCalledTimes(5);
    const retried = JSON.stringify(tree.toJSON());
    expect(retried).toContain('Van 2');
    expect(retried.slice(retried.indexOf('Results for'))).not.toContain('Van 1');
    expect(retried).not.toContain('The install could not be reached. Try again.');
    expect(probe.rows.findLast((row) => row.title === 'Van 1')?.selected).toBe(true);
    expect(probe.segments.at(-1)?.chosen).toBe('today');
    await act(async () => tree.unmount());
  });

  it('keeps a cold saved-read failure as a refusal with a working way back', async () => {
    const secret = 'driver /srv/private/report.sql';
    probe.load.mockImplementation((path: string) => {
      if (path === '/v1/reports/saved') {
        return { ...read(null), error: secret, cause: new ApiError(500, secret) };
      }
      if (path === '/v1/vehicles') return read({ vehicles: [UNIT] });
      if (path === '/v1/unit-groups') return read({ groups: [GROUP] });
      return read(null);
    });
    const markup = renderToStaticMarkup(<ReportDetail id="r1" />);
    expect(markup).toContain('The saved report could not be read.');
    expect(markup).toContain('Back');
    expect(markup).not.toContain(secret);
    expect(markup).not.toContain('Run report');
    expect(markup).not.toContain('No rows in this period.');
    await pressWhen('Back');
    expect(probe.pushes).toEqual([reportsHref]);
  });

  it('runs without an editor and never creates or changes a saved report', async () => {
    fetched.mockResolvedValueOnce(Response.json(RESULT, { status: 200 }));
    let tree!: ReactTestRenderer;
    await act(async () => {
      tree = create(<ReportDetail id="r1" />);
    });
    const labels = [...new Set(probe.buttons.map((button) => button.label))].sort();
    expect(labels).toEqual(['Export CSV', 'Export Markdown', 'Run report']);
    expect(labels.join(' ')).not.toMatch(/save|edit|rename|delete/i);
    await pressWhen('Run report');
    expect(fetched).toHaveBeenCalledOnce();
    expect(fetched.mock.calls.map(([url, init]) => `${init?.method} ${String(url)}`)).toEqual([
      'POST https://fleet.test/v1/reports/run?format=json',
    ]);
    const body = JSON.parse(String(fetched.mock.calls[0]?.[1]?.body)) as Record<string, unknown>;
    expect(body).not.toHaveProperty('spec');
    expect(fetched.mock.calls.some(([url]) => String(url).includes('/v1/reports/saved'))).toBe(
      false,
    );
    expect([...new Set(probe.load.mock.calls.map(([path]) => path))].sort()).toEqual([
      '/v1/reports/saved',
      '/v1/unit-groups',
      '/v1/vehicles',
    ]);
    expect(tree).toBeTruthy();
  });
});
