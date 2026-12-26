import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFixtureTransport, FIXTURE_ORIGIN } from '@/api/navigation.fixture';
import type { TachoDue } from '@/api/schema';
import { LIMITS } from '@/config/limits';
import { ThemeProvider } from '@/theme';
import FleetTacho from '../../app/(app)/(fleet)/tacho';
import More from '../../app/(app)/(more)/more/index';
import TachoListScreen from '../../app/(app)/(more)/more/tacho';
import TachoDueScreen from '../../app/(app)/(more)/more/tacho-due/[subject]/[id]';
import { calendarDay } from './labels';

const probe = vi.hoisted(() => ({
  rows: [] as Array<{
    title?: string;
    subtitle?: string;
    value?: string;
    trailing?: ReactNode;
    onPress?: () => void;
    chevron?: boolean;
  }>,
  groups: [] as Array<{ title?: string; note?: string }>,
  chips: [] as Array<{
    label?: string;
    choices: Array<{ value: string; label: string }>;
    chosen: string | null;
    onChoose: (value: string | null) => void;
  }>,
  screenOptions: [] as Array<Record<string, unknown>>,
  buttons: [] as Array<{ label: string; onPress?: () => void }>,
  flat: null as {
    onEndReached?: () => void;
    key?: string;
    data?: unknown[];
  } | null,
  flatMounts: 0,
  allowed: [] as string[],
  subject: 'vehicle',
  id: 'v1',
  due: [] as TachoDue[],
  total: 0,
  failure: null as { message: string; cause?: unknown } | null,
  poll: vi.fn(),
  pollKey: '',
  pollData: null as unknown,
  load: vi.fn(),
  push: vi.fn(),
  replace: vi.fn(),
  back: vi.fn(),
}));

const reading = (
  data: unknown = null,
  extra: Partial<{ pending: boolean; loading: boolean; error: string | null; cause: unknown }> = {},
) => ({
  data,
  error: probe.failure?.message ?? null,
  cause: probe.failure?.cause ?? null,
  loading: false,
  pending: false,
  reload: vi.fn(),
  ...extra,
});

type Children = { children?: ReactNode };

vi.mock('@/api/hooks', () => ({
  useLoad: (...args: unknown[]) => probe.load(...args),
  usePoll: (path: string, options?: { query?: Record<string, string> }) => {
    const key = `${path}|${JSON.stringify(options)}`;
    if (probe.pollKey !== key) {
      probe.pollKey = key;
      probe.pollData = probe.poll(path, options);
    }
    return probe.pollData;
  },
  useWatching: () => true,
  useSend: () => ({ send: vi.fn(), busy: false, error: null }),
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
vi.mock('@/api/session', () => ({
  useSession: () => ({
    base: 'https://fleet.test',
    lost: vi.fn(),
    measurement: { distance: 'km', speed: 'kmh', volume: 'l', temperature: 'c' },
    readerTimezone: 'Pacific/Honolulu',
    organizationTimezone: 'UTC',
  }),
}));
vi.mock('expo-router', () => ({
  Stack: {
    Screen: ({ options }: { options?: Record<string, unknown> }) => {
      if (options) probe.screenOptions.push(options);
      return null;
    },
  },
  useLocalSearchParams: () => ({ subject: probe.subject, id: probe.id }),
  useCanGoBack: () => true,
  router: { push: probe.push, replace: probe.replace, back: probe.back },
}));
vi.mock('@/lib/feel', () => ({
  feel: { select: vi.fn(), tap: vi.fn(), done: vi.fn(), refused: vi.fn() },
}));
vi.mock('react-native', async () => {
  const { useEffect } = await import('react');
  return {
    View: ({ children }: Children) => <div>{children}</div>,
    Text: ({ children }: Children) => <span>{children}</span>,
    ScrollView: ({ children }: Children) => <div>{children}</div>,
    Pressable: ({ children }: Children) => <div>{children}</div>,
    ActivityIndicator: () => <progress />,
    StyleSheet: { hairlineWidth: 0.5 },
    Platform: { OS: 'ios', select: ({ ios }: { ios: unknown }) => ios },
    useColorScheme: () => 'light',
    FlatList: (props: {
      data?: unknown[];
      renderItem?: (input: { item: unknown; index: number }) => ReactNode;
      ListHeaderComponent?: ReactNode;
      ListEmptyComponent?: ReactNode;
      ListFooterComponent?: ReactNode;
      onEndReached?: () => void;
      key?: string;
    }) => {
      useEffect(() => {
        probe.flatMounts += 1;
        return () => {
          probe.flatMounts -= 1;
        };
      }, []);
      probe.flat = props;
      return (
        <div>
          {props.ListHeaderComponent}
          {props.data && props.data.length > 0
            ? props.data.map((item, index) => (
                <div key={JSON.stringify(item)}>{props.renderItem?.({ item, index })}</div>
              ))
            : props.ListEmptyComponent}
          {props.ListFooterComponent}
        </div>
      );
    },
    RefreshControl: () => null,
  };
});
vi.mock('@/ui', () => {
  const box = ({ children }: Children) => <div>{children}</div>;
  return {
    Page: box,
    Inset: box,
    Group: ({ title, note, children }: Children & { title?: string; note?: string }) => {
      probe.groups.push({ title, note });
      return (
        <section>
          {title}
          {note}
          {children}
        </section>
      );
    },
    Card: box,
    RowDivider: () => null,
    Refusal: box,
    Empty: box,
    Busy: ({ label }: { label?: string }) => <span>{label}</span>,
    Missing: box,
    Txt: ({ children }: Children) => <span>{children}</span>,
    Row: box,
    Pill: ({ label }: { label?: string }) => <span>{label}</span>,
    Icon: () => null,
    ListRow: (props: {
      title?: string;
      subtitle?: string;
      value?: string;
      trailing?: ReactNode;
      onPress?: () => void;
      chevron?: boolean;
    }) => {
      probe.rows.push(props);
      return (
        <div>
          {props.title}
          {props.subtitle}
          {props.value}
          {props.trailing}
        </div>
      );
    },
    Button: (props: { label: string; onPress?: () => void }) => {
      probe.buttons.push(props);
      return <button type="button">{props.label}</button>;
    },
    Chips: (props: {
      label?: string;
      choices: Array<{ value: string; label: string }>;
      chosen: string | null;
      onChoose: (value: string | null) => void;
    }) => {
      probe.chips.push(props);
      return <div>{props.choices.map((choice) => choice.label).join(' ')}</div>;
    },
  };
});

const show = (child: ReactNode) => renderToStaticMarkup(<ThemeProvider>{child}</ThemeProvider>);

const vehicle: TachoDue = {
  subject: 'vehicle',
  id: 'v1',
  name: 'Van 7',
  trackedFrom: '2024-01-01',
  coveredThrough: '2024-06-30',
  dueOn: '2024-09-28',
  state: 'overdue',
  cardExpiresOn: null,
  cardExpired: false,
  lockGaps: [
    {
      lockIn: '2024-07-01T08:00:00.000Z',
      lockOut: '2024-07-02T09:30:00.000Z',
      companyName: 'Nordic Freight',
    },
    {
      lockIn: '2024-07-05T10:00:00.000Z',
      lockOut: null,
      companyName: 'Baltic Haulage',
    },
  ],
};
const driver: TachoDue = {
  subject: 'driver',
  id: 'd1',
  name: 'Ada Driver',
  trackedFrom: '2024-02-01',
  coveredThrough: null,
  dueOn: '2024-02-29',
  state: 'soon',
  cardExpiresOn: '2024-04-15',
  cardExpired: true,
  lockGaps: [],
};
const ok: TachoDue = {
  subject: 'driver',
  id: 'd2',
  name: 'Ben Driver',
  trackedFrom: '2024-01-01',
  coveredThrough: '2024-02-20',
  dueOn: '2024-03-20',
  state: 'ok',
  cardExpiresOn: '2027-01-01',
  cardExpired: false,
  lockGaps: [],
};

beforeEach(() => {
  probe.rows.length = 0;
  probe.groups.length = 0;
  probe.chips.length = 0;
  probe.screenOptions.length = 0;
  probe.buttons.length = 0;
  probe.flat = null;
  probe.flatMounts = 0;
  probe.allowed = ['tacho.read'];
  probe.subject = 'vehicle';
  probe.id = 'v1';
  probe.due = [vehicle, driver, ok];
  probe.total = 3;
  probe.failure = null;
  probe.pollKey = '';
  probe.pollData = null;
  vi.clearAllMocks();
  probe.poll.mockImplementation((_path: string, options?: { query?: Record<string, string> }) => {
    if (probe.failure) return reading();
    const query = options?.query ?? {};
    let due = probe.due;
    if (query.subject) due = due.filter((entry) => entry.subject === query.subject);
    if (query.state) due = due.filter((entry) => entry.state === query.state);
    return reading({
      due,
      total: probe.total,
      page: Number(query.page ?? '1'),
      pageSize: Number(query.pageSize ?? '25'),
    });
  });
  probe.load.mockImplementation(() => reading());
});

describe('Tachograph list and filters', () => {
  it('refuses a direct link without tacho.read and never polls', () => {
    probe.allowed = ['drivers.read'];
    const markup = show(<TachoListScreen />);
    expect(markup).toContain('This screen needs tacho.read');
    expect(markup).toContain('does not allow');
    expect(probe.poll).not.toHaveBeenCalled();
  });

  it('keeps the fleet alias on the same guarded screen', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    probe.allowed = [];
    expect(show(<FleetTacho />)).toContain('This screen needs tacho.read');
    expect(probe.poll).not.toHaveBeenCalled();
    probe.allowed = ['tacho.read'];
    let widget: ReactTestRenderer | undefined;
    try {
      await act(async () => {
        widget = create(
          <ThemeProvider>
            <FleetTacho />
          </ThemeProvider>,
        );
      });
      const markup = JSON.stringify(widget?.toJSON());
      expect(markup).toContain('Van 7');
      expect(markup).toContain('Ada Driver');
    } finally {
      if (widget) await act(async () => widget?.unmount());
      vi.unstubAllGlobals();
    }
  });

  it('loads GET /v1/tacho/due with subject, state and paging filters', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    let widget: ReactTestRenderer | undefined;
    try {
      await act(async () => {
        widget = create(
          <ThemeProvider>
            <TachoListScreen />
          </ThemeProvider>,
        );
      });
      expect(probe.poll).toHaveBeenCalledWith('/v1/tacho/due', {
        query: {
          subject: undefined,
          state: undefined,
          page: '1',
          pageSize: '25',
        },
      });
      expect([...new Set(probe.chips.map((chip) => chip.label))]).toEqual(['Subject', 'State']);
      expect(
        probe.chips
          .findLast((chip) => chip.label === 'Subject')
          ?.choices.map((choice) => choice.value),
      ).toEqual(['vehicle', 'driver']);
      expect(
        probe.chips
          .findLast((chip) => chip.label === 'State')
          ?.choices.map((choice) => choice.value),
      ).toEqual(['overdue', 'soon', 'ok']);
      const subject = probe.chips.findLast((chip) => chip.label === 'Subject');
      const state = probe.chips.findLast((chip) => chip.label === 'State');
      await act(async () => subject?.onChoose('driver'));
      await act(async () => state?.onChoose('overdue'));
      expect(probe.poll).toHaveBeenLastCalledWith('/v1/tacho/due', {
        query: {
          subject: 'driver',
          state: 'overdue',
          page: '1',
          pageSize: '25',
        },
      });
      expect(JSON.stringify(widget?.toJSON())).toContain('No downloads match these filters.');
      await act(async () => {
        subject?.onChoose(null);
        state?.onChoose(null);
      });
      expect(JSON.stringify(widget?.toJSON())).toContain('Van 7');
      expect(probe.poll).toHaveBeenLastCalledWith('/v1/tacho/due', {
        query: { subject: undefined, state: undefined, page: '1', pageSize: '25' },
      });
    } finally {
      if (widget) await act(async () => widget?.unmount());
      vi.unstubAllGlobals();
    }
  });

  it('distinguishes an unfiltered empty install from a filter with no matches', () => {
    probe.due = [];
    probe.total = 0;
    const unfiltered = renderToStaticMarkup(
      <ThemeProvider>
        <TachoListScreen />
      </ThemeProvider>,
    );
    expect(unfiltered).toContain('No vehicle unit or driver card is tracked yet.');
    expect(unfiltered).not.toContain('No downloads match these filters.');
  });

  it('opens both list subjects on the shared due detail route', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    let widget: ReactTestRenderer | undefined;
    try {
      await act(async () => {
        widget = create(
          <ThemeProvider>
            <TachoListScreen />
          </ThemeProvider>,
        );
      });
      const vehicleRow = probe.rows.find((entry) => entry.title === 'Van 7');
      expect(vehicleRow?.onPress).toBeDefined();
      await act(async () => vehicleRow?.onPress?.());
      expect(probe.push).toHaveBeenCalledWith({
        pathname: '/more/tacho-due/[subject]/[id]',
        params: { subject: 'vehicle', id: 'v1' },
      });
      probe.push.mockClear();
      const driverRow = probe.rows.find((entry) => entry.title === 'Ada Driver');
      expect(driverRow?.onPress).toBeDefined();
      await act(async () => driverRow?.onPress?.());
      expect(probe.push).toHaveBeenCalledWith({
        pathname: '/more/tacho-due/[subject]/[id]',
        params: { subject: 'driver', id: 'd1' },
      });
    } finally {
      if (widget) await act(async () => widget?.unmount());
      vi.unstubAllGlobals();
    }
  });

  it('advances pages and keeps filters when opening a row and returning', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    probe.total = 30;
    let widget: ReactTestRenderer | undefined;
    try {
      await act(async () => {
        widget = create(
          <ThemeProvider>
            <TachoListScreen />
          </ThemeProvider>,
        );
      });
      expect(probe.flatMounts).toBe(1);
      await act(async () => probe.flat?.onEndReached?.());
      expect(probe.flatMounts).toBe(1);
      expect(probe.poll).toHaveBeenLastCalledWith('/v1/tacho/due', {
        query: { subject: undefined, state: undefined, page: '2', pageSize: '25' },
      });
      const subject = probe.chips.findLast((chip) => chip.label === 'Subject');
      await act(async () => subject?.onChoose('driver'));
      expect(probe.flatMounts).toBe(1);
      expect(probe.poll).toHaveBeenLastCalledWith('/v1/tacho/due', {
        query: { subject: 'driver', state: undefined, page: '1', pageSize: '25' },
      });
      expect(probe.chips.findLast((chip) => chip.label === 'Subject')?.chosen).toBe('driver');
      const row = probe.rows.find((entry) => entry.title === 'Ada Driver');
      expect(row?.onPress).toBeDefined();
      await act(async () => row?.onPress?.());
      expect(probe.push).toHaveBeenCalledWith({
        pathname: '/more/tacho-due/[subject]/[id]',
        params: { subject: 'driver', id: 'd1' },
      });
      // A same-screen poll refreshes the rows without unmounting the native list; native scroll
      // state stays with that mounted list, and this test does not synthesize restoration.
      probe.pollData = reading({
        due: [driver],
        total: 1,
        page: 1,
        pageSize: LIMITS.pageSize,
      });
      await act(async () => {
        widget?.update(
          <ThemeProvider>
            <TachoListScreen />
          </ThemeProvider>,
        );
      });
      expect(probe.flatMounts).toBe(1);
      expect(probe.chips.findLast((chip) => chip.label === 'Subject')?.chosen).toBe('driver');
      expect(probe.rows.some((entry) => entry.title === 'Ada Driver')).toBe(true);
    } finally {
      if (widget) await act(async () => widget?.unmount());
      vi.unstubAllGlobals();
    }
  });

  it('offers Tachograph in More only with tacho.read', () => {
    probe.allowed = ['drivers.read'];
    let markup = show(<More />);
    expect(markup).not.toContain('Tachograph');
    probe.allowed = ['tacho.read'];
    markup = show(<More />);
    expect(markup).toContain('Tachograph');
    probe.rows.find((row) => row.title === 'Tachograph')?.onPress?.();
    expect(probe.push).toHaveBeenCalledWith({ pathname: '/more/tacho' });
  });
});

describe('Tachograph due detail', () => {
  it('shows tracking start, null covered-through, the estimate, card expiry and every lock gap', () => {
    probe.subject = 'driver';
    probe.id = 'd1';
    probe.poll.mockImplementation(() =>
      reading({ due: [vehicle, driver, ok], total: 3, page: 1, pageSize: 25 }),
    );
    const markup = show(<TachoDueScreen />);
    expect(probe.poll).toHaveBeenCalledWith('/v1/tacho/due', {
      query: { subject: 'driver', page: '1', pageSize: String(LIMITS.pageSize) },
      resetOnKeyChange: true,
    });
    expect(markup).toContain('Opening the driver screen needs drivers.read.');
    expect(markup).toContain('Tracked from');
    expect(markup).toContain(calendarDay(driver.trackedFrom));
    expect(markup).toContain('Covered through');
    expect(markup).toContain('No first download');
    expect(markup).toContain('Estimated due date');
    expect(markup).toContain(calendarDay(driver.dueOn));
    expect(markup).toContain('Card expiry');
    expect(markup).toContain(calendarDay(driver.cardExpiresOn ?? ''));
    expect(markup).toContain('Expired');
  });

  it('lists every lock gap of a vehicle unit', () => {
    probe.subject = 'vehicle';
    probe.id = 'v1';
    const markup = show(<TachoDueScreen />);
    expect(probe.poll).toHaveBeenCalledWith('/v1/tacho/due', {
      query: { subject: 'vehicle', page: '1', pageSize: String(LIMITS.pageSize) },
      resetOnKeyChange: true,
    });
    expect(markup).toContain('Nordic Freight');
    expect(markup).toContain('Baltic Haulage');
    expect(probe.rows.filter((row) => row.title?.includes('Haulage'))).toHaveLength(1);
    expect(probe.groups.some((group) => group.title === 'Lock gaps')).toBe(true);
  });

  it('opens a vehicle unit even when drivers.read is also held', () => {
    probe.allowed = ['tacho.read', 'drivers.read'];
    probe.subject = 'vehicle';
    probe.id = 'v1';
    show(<TachoDueScreen />);
    const row = probe.rows.find((entry) => entry.title === 'Van 7');
    expect(row?.onPress).toBeDefined();
    row?.onPress?.();
    expect(probe.push).toHaveBeenCalledTimes(1);
    expect(probe.push).toHaveBeenCalledWith({ pathname: '/unit/[id]', params: { id: 'v1' } });
  });

  it('opens a driver screen only with drivers.read', () => {
    probe.subject = 'driver';
    probe.id = 'd1';
    probe.allowed = ['tacho.read'];
    show(<TachoDueScreen />);
    expect(probe.rows.find((entry) => entry.title === 'Ada Driver')?.onPress).toBeUndefined();
    expect(probe.rows.find((entry) => entry.title === 'Ada Driver')?.chevron).toBe(false);
    probe.rows.length = 0;
    probe.push.mockClear();
    probe.allowed = ['tacho.read', 'drivers.read'];
    show(<TachoDueScreen />);
    const row = probe.rows.find((entry) => entry.title === 'Ada Driver');
    expect(row?.onPress).toBeDefined();
    row?.onPress?.();
    expect(probe.push).toHaveBeenCalledTimes(1);
    expect(probe.push).toHaveBeenCalledWith({
      pathname: '/more/driver/[id]',
      params: { id: 'd1' },
    });
    expect(probe.push).not.toHaveBeenCalledWith(
      expect.objectContaining({ pathname: '/unit/[id]' }),
    );
  });

  it('refuses a direct detail link without tacho.read even when drivers.read is held', () => {
    probe.allowed = ['drivers.read'];
    const markup = show(<TachoDueScreen />);
    expect(markup).toContain('This screen needs tacho.read');
    expect(probe.poll).not.toHaveBeenCalled();
  });

  it('rejects an invalid subject before requesting any due page', () => {
    probe.subject = 'bogus';
    probe.id = 'v1';
    expect(show(<TachoDueScreen />)).toContain('This download is not tracked on this install.');
    expect(probe.poll).not.toHaveBeenCalled();
  });

  it('finds a target row beyond the first page of its subject', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    probe.subject = 'driver';
    probe.id = 'd2';
    probe.poll.mockImplementation((_path: string, options?: { query?: Record<string, string> }) => {
      const page = Number(options?.query?.page ?? '1');
      return page === 2
        ? reading({ due: [ok], total: 30, page: 2, pageSize: LIMITS.pageSize })
        : reading({ due: [driver], total: 30, page: 1, pageSize: LIMITS.pageSize });
    });
    let widget: ReactTestRenderer | undefined;
    try {
      await act(async () => {
        widget = create(
          <ThemeProvider>
            <TachoDueScreen />
          </ThemeProvider>,
        );
      });
      expect(probe.poll.mock.calls.map(([, options]) => options?.query)).toEqual([
        { subject: 'driver', page: '1', pageSize: String(LIMITS.pageSize) },
        { subject: 'driver', page: '2', pageSize: String(LIMITS.pageSize) },
      ]);
      expect(JSON.stringify(widget?.toJSON())).toContain('Ben Driver');
    } finally {
      if (widget) await act(async () => widget?.unmount());
      vi.unstubAllGlobals();
    }
  });

  it('keeps waiting instead of claiming missing while the next page is delayed', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    probe.subject = 'driver';
    probe.id = 'd2';
    probe.poll.mockImplementation((_path: string, options?: { query?: Record<string, string> }) => {
      const page = Number(options?.query?.page ?? '1');
      return page === 2
        ? reading(null, { pending: true })
        : reading({ due: [driver], total: 30, page: 1, pageSize: LIMITS.pageSize });
    });
    let widget: ReactTestRenderer | undefined;
    try {
      await act(async () => {
        widget = create(
          <ThemeProvider>
            <TachoDueScreen />
          </ThemeProvider>,
        );
      });
      expect(probe.poll).toHaveBeenLastCalledWith(
        '/v1/tacho/due',
        expect.objectContaining({
          query: { subject: 'driver', page: '2', pageSize: String(LIMITS.pageSize) },
        }),
      );
      const markup = JSON.stringify(widget?.toJSON());
      expect(markup).toContain('Asking the install when this download is due…');
      expect(markup).not.toContain('This download is not tracked on this install.');
    } finally {
      if (widget) await act(async () => widget?.unmount());
      vi.unstubAllGlobals();
    }
  });

  it('reports a record missing only after exhausting its subject pages', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    probe.subject = 'driver';
    probe.id = 'missing';
    probe.poll.mockImplementation((_path: string, options?: { query?: Record<string, string> }) => {
      const page = Number(options?.query?.page ?? '1');
      return reading({
        due: page === 2 ? [ok] : [driver],
        total: 30,
        page,
        pageSize: LIMITS.pageSize,
      });
    });
    let widget: ReactTestRenderer | undefined;
    try {
      await act(async () => {
        widget = create(
          <ThemeProvider>
            <TachoDueScreen />
          </ThemeProvider>,
        );
      });
      expect(probe.poll.mock.calls.map(([, options]) => options?.query?.page)).toEqual(['1', '2']);
      expect(JSON.stringify(widget?.toJSON())).toContain(
        'This download is not tracked on this install.',
      );
    } finally {
      if (widget) await act(async () => widget?.unmount());
      vi.unstubAllGlobals();
    }
  });

  it('shows a read refusal when the due list has no answer', () => {
    probe.failure = { message: 'Network down' };
    const markup = show(<TachoDueScreen />);
    expect(markup).toContain('The install could not be reached. Try again.');
  });

  it('shows the read refusal instead of missing when a later page fails', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    probe.subject = 'driver';
    probe.id = 'd2';
    probe.poll.mockImplementation((_path: string, options?: { query?: Record<string, string> }) => {
      const page = Number(options?.query?.page ?? '1');
      return page === 2
        ? reading(null, { error: 'Network down' })
        : reading({ due: [driver], total: 30, page: 1, pageSize: LIMITS.pageSize });
    });
    let widget: ReactTestRenderer | undefined;
    try {
      await act(async () => {
        widget = create(
          <ThemeProvider>
            <TachoDueScreen />
          </ThemeProvider>,
        );
      });
      expect(probe.poll.mock.calls.map(([, options]) => options?.query?.page)).toEqual(['1', '2']);
      const markup = JSON.stringify(widget?.toJSON());
      expect(markup).toContain('The install could not be reached. Try again.');
      expect(markup).not.toContain('This download is not tracked on this install.');
    } finally {
      if (widget) await act(async () => widget?.unmount());
      vi.unstubAllGlobals();
    }
  });
});

describe('staged hosted Tachograph fixture', () => {
  it('turns the unfiltered list empty only after both populated detail flows', async () => {
    type Page = { due: Array<{ subject: string; id: string; state: string }>; total: number };
    const fixture = createFixtureTransport();
    const readPage = async (query: Record<string, string>) => {
      const url = new URL('/v1/tacho/due', FIXTURE_ORIGIN);
      for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
      const response = await fixture.fetch(url);
      expect(response.status).toBe(200);
      return (await response.json()) as Page;
    };
    const page = { page: '1', pageSize: String(LIMITS.pageSize) };
    expect((await readPage(page)).due.map((entry) => entry.state)).toEqual([
      'overdue',
      'soon',
      'ok',
    ]);
    // The hosted flow filters driver cards before opening any detail; that list read must not
    // count as the later driver-card detail lookup.
    expect((await readPage({ subject: 'driver', ...page })).total).toBe(2);
    expect((await readPage(page)).total).toBe(3);
    expect((await readPage({ subject: 'driver', state: 'overdue', ...page })).due).toEqual([]);
    expect((await readPage({ subject: 'driver', ...page })).total).toBe(2);
    expect((await readPage(page)).total).toBe(3);
    const vehicle = await readPage({ subject: 'vehicle', ...page });
    expect(vehicle.due).toMatchObject([{ subject: 'vehicle', id: 'fixture-1' }]);
    expect((await readPage(page)).total).toBe(3);
    expect((await readPage({ subject: 'driver', ...page })).total).toBe(2);
    const empty = await readPage(page);
    expect(empty).toMatchObject({ due: [], total: 0 });
    expect((await readPage({ subject: 'driver', ...page })).total).toBe(0);
    expect((await readPage({ subject: 'vehicle', ...page })).total).toBe(0);
    const unlisted = new URL('/v1/tacho/due', FIXTURE_ORIGIN);
    for (const [name, value] of Object.entries({ subject: 'driver', state: 'soon', ...page })) {
      unlisted.searchParams.set(name, value);
    }
    expect((await fixture.fetch(unlisted)).status).toBe(400);
  });
});

describe('calendar days on due dates', () => {
  it('reads YYYY-MM-DD as the same calendar day in any phone timezone', () => {
    const original = process.env.TZ;
    try {
      for (const zone of ['Pacific/Honolulu', 'Pacific/Kiritimati', 'UTC']) {
        process.env.TZ = zone;
        expect(calendarDay('2024-03-01')).toBe('Fri, Mar 1');
        expect(calendarDay('2023-12-31')).toBe('Sun, Dec 31');
        expect(calendarDay('2024-01-01')).toBe('Mon, Jan 1');
      }
    } finally {
      if (original === undefined) delete process.env.TZ;
      else process.env.TZ = original;
    }
  });
});
