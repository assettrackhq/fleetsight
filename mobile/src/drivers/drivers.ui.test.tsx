import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api/client';
import type { Driver, DriverAssignment, DriverDetail, DriverIdent, DriverRow } from '@/api/schema';
import { dateTime } from '@/lib/format';
import { ThemeProvider } from '@/theme';
import Drivers from '../../app/(app)/(fleet)/drivers';
import DriverScreen from '../../app/(app)/(more)/more/driver/[id]';
import { useUnsavedChanges } from '../navigation/unsaved';
import { AddDriver } from './AddDriver';
import { DriverAssignments } from './DriverAssignments';
import { DriverErase } from './DriverErase';
import { DriverIdentifiers } from './DriverIdentifiers';
import { DriverPerson } from './DriverPerson';

const probe = vi.hoisted(() => ({
  rows: [] as Array<{
    title?: string;
    subtitle?: string;
    value?: string;
    trailing?: ReactNode;
    onPress?: () => void;
  }>,
  fields: [] as Array<{ label?: string; value: string; onChangeText: (value: string) => void }>,
  buttons: [] as Array<{
    label: string;
    onPress?: () => void;
    disabled?: boolean;
    busy?: boolean;
  }>,
  segments: [] as Array<{
    label?: string;
    choices: Array<{ value: string; label: string }>;
    chosen: string;
    onChoose: (value: string) => void;
  }>,
  chips: [] as Array<{
    label?: string;
    choices: Array<{ value: string; label: string }>;
    chosen: string | null;
    onChoose: (value: string | null) => void;
  }>,
  groups: [] as Array<{ title?: string; note?: string }>,
  screenOptions: [] as Array<Record<string, unknown>>,
  taps: [] as Array<{ label?: string; onPress?: () => void }>,
  allowed: [] as string[],
  driverId: 'd1',
  errors: {} as Record<string, string | null>,
  load: vi.fn(),
  poll: vi.fn(),
  send: vi.fn(),
  ask: vi.fn(),
  push: vi.fn(),
  replace: vi.fn(),
  preventRemove: false,
  preventCallback: undefined as ((options: { repeat: () => void }) => void) | undefined,
}));

type Children = { children?: ReactNode };

vi.mock('@/api/hooks', () => ({
  useLoad: (...args: unknown[]) => probe.load(...args),
  usePoll: (...args: unknown[]) => probe.poll(...args),
  useSend: (method: string, path: string) => ({
    send: (options: unknown) => probe.send(method, path, options),
    busy: false,
    error: probe.errors[`${method}:${path}`] ?? null,
  }),
}));
vi.mock('@/api/session', () => ({
  useSession: () => ({ readerTimezone: 'America/New_York' }),
}));
vi.mock('@/lib/pages', () => ({
  usePaging: (filter: string) => ({ filter, page: 1, restart: vi.fn(), advance: vi.fn() }),
  usePaged: (
    _paging: unknown,
    load: {
      data: { drivers?: DriverRow[]; assignments?: DriverAssignment[] } | null;
      pending: boolean;
      reload: () => void;
    },
    rowsOf: (answer: never) => unknown[],
  ) => {
    const data = load.pending ? null : load.data;
    return {
      rows: data ? rowsOf(data as never) : [],
      more: false,
      pulling: false,
      pull: vi.fn(),
      reload: load.reload,
      next: vi.fn(),
    };
  },
}));
vi.mock('@/api/access', () => ({
  useAccess: () => ({
    loading: false,
    error: null,
    answer: { role: probe.allowed.length ? 'operator' : 'viewer', allowed: probe.allowed },
    can: (action: string) => probe.allowed.includes(action),
  }),
  accessDecision: (_access: unknown, action: string) =>
    probe.allowed.includes(action)
      ? { state: 'ready', message: null }
      : {
          state: 'denied',
          message: `This screen needs ${action}, which your viewer role does not allow.`,
        },
}));
vi.mock('expo-router', () => ({
  Stack: {
    Screen: ({ options }: { options?: Record<string, unknown> }) => {
      if (options) probe.screenOptions.push(options);
      return null;
    },
  },
  useLocalSearchParams: () => ({ id: probe.driverId }),
  useCanGoBack: () => false,
  usePreventRemove: (prevent: boolean, callback?: (options: { repeat: () => void }) => void) => {
    probe.preventRemove = prevent;
    probe.preventCallback = callback;
  },
  router: {
    push: probe.push,
    replace: probe.replace,
    back: vi.fn(),
  },
}));
vi.mock('@/lib/feel', () => ({
  feel: { select: vi.fn(), tap: vi.fn(), done: vi.fn(), refused: vi.fn() },
}));
vi.mock('react-native', () => ({
  View: ({ children }: Children) => <div>{children}</div>,
  Text: ({ children }: Children) => <span>{children}</span>,
  ScrollView: ({ children }: Children) => <div>{children}</div>,
  Pressable: ({ children }: Children) => <div>{children}</div>,
  TextInput: (props: object) => <input {...props} />,
  ActivityIndicator: () => <progress />,
  StyleSheet: { hairlineWidth: 0.5 },
  Platform: { OS: 'ios', select: ({ ios }: { ios: unknown }) => ios },
  useColorScheme: () => 'light',
  FlatList: ({
    data,
    renderItem,
    ListHeaderComponent,
    ListEmptyComponent,
    ListFooterComponent,
  }: {
    data?: unknown[];
    renderItem?: (input: { item: unknown; index: number }) => ReactNode;
    ListHeaderComponent?: ReactNode;
    ListEmptyComponent?: ReactNode;
    ListFooterComponent?: ReactNode;
  }) => (
    <div>
      {ListHeaderComponent}
      {data && data.length > 0
        ? data.map((item, index) => (
            <div key={JSON.stringify(item)}>{renderItem?.({ item, index })}</div>
          ))
        : ListEmptyComponent}
      {ListFooterComponent}
    </div>
  ),
  RefreshControl: () => null,
}));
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
    Tap: ({ label, onPress, children }: Children & { label?: string; onPress?: () => void }) => {
      probe.taps.push({ label, onPress });
      return <div>{children}</div>;
    },
    Row: box,
    Pill: () => null,
    Icon: () => null,
    Frame: box,
    Bars: () => null,
    Thread: () => null,
    TownsCredit: () => null,
    ListRow: (props: {
      title?: string;
      subtitle?: string;
      value?: string;
      trailing?: ReactNode;
      onPress?: () => void;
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
    RowField: (props: { label?: string; value: string; onChangeText: (value: string) => void }) => {
      probe.fields.push(props);
      return <input aria-label={props.label} value={props.value} readOnly />;
    },
    Button: (props: {
      label: string;
      onPress?: () => void;
      disabled?: boolean;
      busy?: boolean;
    }) => {
      probe.buttons.push(props);
      return <button type="button">{props.label}</button>;
    },
    Segments: (props: {
      label?: string;
      choices: Array<{ value: string; label: string }>;
      chosen: string;
      onChoose: (value: string) => void;
    }) => {
      probe.segments.push(props);
      return <div>{props.choices.map((choice) => choice.label).join(' ')}</div>;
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
    ask: (...args: unknown[]) => probe.ask(...args),
  };
});

const show = (child: ReactNode) => renderToStaticMarkup(<ThemeProvider>{child}</ThemeProvider>);
const driver = {
  id: 'd1',
  name: 'Ada Driver',
  employeeNumber: 'E-7',
  status: 'active' as const,
  trackingSince: '2025-01-02',
  erasedAt: null,
  createdAt: '2025-01-01T00:00:00.000Z',
};
const activeIdent: DriverIdent = {
  id: 'i1',
  kind: 'tacho_card',
  value: 'PL12345678901234',
  issuingState: 'PL',
  expiresOn: '2027-05-06',
  validFrom: '2025-01-01T00:00:00.000Z',
  validTo: null,
};
const endedIdent: DriverIdent = {
  id: 'i2',
  kind: 'rfid',
  value: 'KEY-2',
  issuingState: null,
  expiresOn: null,
  validFrom: '2024-01-01T00:00:00.000Z',
  validTo: '2026-01-02T03:04:05.000Z',
};
const manual: DriverAssignment = {
  id: 'a1',
  driverId: 'd1',
  vehicleId: 'v1',
  vehicleName: 'Van 1',
  beganAt: '2026-01-01T08:00:00.000Z',
  endedAt: null,
  source: 'manual',
};
const tacho: DriverAssignment = {
  ...manual,
  id: 'a2',
  vehicleId: 'v2',
  vehicleName: 'Truck 2',
  source: 'tacho',
};
const detail: DriverDetail = {
  driver,
  current: { vehicleId: 'v1', vehicleName: 'Van 1' },
  groups: [],
  idents: [activeIdent, endedIdent],
};
const row: DriverRow = { driver, current: detail.current, groups: [] };
const reading = (data: unknown = null) => ({
  data,
  error: null,
  cause: null,
  loading: false,
  pending: false,
  reload: vi.fn(),
});

beforeEach(() => {
  probe.rows.length = 0;
  probe.fields.length = 0;
  probe.buttons.length = 0;
  probe.segments.length = 0;
  probe.chips.length = 0;
  probe.groups.length = 0;
  probe.screenOptions.length = 0;
  probe.taps.length = 0;
  probe.allowed = ['drivers.read'];
  probe.driverId = 'd1';
  probe.errors = {};
  probe.preventRemove = false;
  probe.preventCallback = undefined;
  vi.clearAllMocks();
  probe.load.mockImplementation((path: string) => {
    if (path === '/v1/drivers/{id}') return reading(detail);
    if (path === '/v1/vehicles') {
      return reading({ vehicles: [{ id: 'v1', name: 'Van 1' }] });
    }
    return reading();
  });
  probe.poll.mockImplementation((path: string) => {
    if (path === '/v1/drivers') {
      return reading({ drivers: [row], total: 1, page: 1, pageSize: 25 });
    }
    if (path === '/v1/drivers/{id}/assignments') {
      return reading({ assignments: [manual, tacho], total: 2, page: 1, pageSize: 25 });
    }
    return reading(detail);
  });
  probe.send.mockResolvedValue(null);
});

describe('driver list and permissions', () => {
  it('keeps typed search/paging, exposes active/left filters and opens the driver record', () => {
    probe.allowed = ['drivers.read', 'drivers.write'];
    const markup = show(<Drivers />);
    expect(probe.poll).toHaveBeenCalledWith('/v1/drivers', {
      query: { page: '1', pageSize: '25' },
    });
    expect(probe.segments.find((part) => part.label === 'Driver status')?.choices).toEqual([
      { value: 'all', label: 'All' },
      { value: 'active', label: 'Active' },
      { value: 'left', label: 'Left' },
    ]);
    const item = probe.rows.find((entry) => entry.title === 'Ada Driver');
    expect(item?.onPress).toBeDefined();
    item?.onPress?.();
    expect(probe.push).toHaveBeenCalledWith({
      pathname: '/more/driver/[id]',
      params: { id: 'd1' },
    });
    expect(markup).toContain('Ada Driver');
    const header = probe.screenOptions.find((options) => options.title === 'Drivers');
    expect(header?.headerSearchBarOptions).toBeDefined();
    if (typeof header?.headerRight === 'function') show(header.headerRight());
    expect(probe.taps.map((tap) => tap.label)).toEqual(['Add driver', 'Tachograph downloads']);
  });

  it('offers no Add driver action to a reader while keeping tachograph downloads', () => {
    show(<Drivers />);
    const header = probe.screenOptions.find((options) => options.title === 'Drivers');
    if (typeof header?.headerRight === 'function') show(header.headerRight());
    expect(probe.taps.map((tap) => tap.label)).toEqual(['Tachograph downloads']);
  });

  it('denies a direct driver link without mounting the record read', () => {
    probe.allowed = [];
    const markup = show(<DriverScreen />);
    expect(markup).toContain('drivers.read');
    expect(probe.load).not.toHaveBeenCalledWith('/v1/drivers/{id}', expect.anything());
    expect(probe.poll).not.toHaveBeenCalledWith('/v1/drivers/{id}', expect.anything());
  });

  it('shows the safe 404 explanation and a working Back for a missing driver', () => {
    probe.poll.mockImplementation((path: string) =>
      path === '/v1/drivers/{id}'
        ? {
            ...reading(),
            error: 'Secret path /var/lib/routly/driver',
            cause: new ApiError(404, 'Secret path /var/lib/routly/driver'),
          }
        : reading(detail),
    );
    const markup = show(<DriverScreen />);
    expect(markup).toContain('This record is no longer available.');
    expect(markup).not.toContain('Secret path');
    probe.buttons.find((button) => button.label === 'Back')?.onPress?.();
    expect(probe.replace).toHaveBeenCalledWith({ pathname: '/more' });
  });
});

describe('driver detail reads and writes', () => {
  it('shows current vehicle, identifiers, paged assignments and hides writes for a reader', () => {
    const markup = show(<DriverScreen />);
    expect(markup).toContain('Van 1');
    expect(markup).toContain('Tachograph card');
    expect(markup).toContain('Issued PL');
    expect(markup).toContain('Expires 2027-05-06');
    expect(markup).toContain('Ended');
    expect(markup).toContain('Tachograph · read-only');
    expect(probe.rows.find((entry) => entry.value === 'Tachograph · read-only')?.onPress).toBe(
      undefined,
    );
    expect(markup).not.toContain('Save');
    expect(markup).not.toContain('Add identifier');
    expect(markup).not.toContain('Add manual assignment');
    expect(markup).not.toContain('Erase personal details');
  });

  it('keeps saved identity and unsaved forms mounted through a poll failure and recovery', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    probe.allowed = ['drivers.read', 'drivers.write'];
    let profile: Omit<ReturnType<typeof reading>, 'error' | 'cause'> & {
      error: string | null;
      cause: unknown;
    } = reading(detail);
    probe.poll.mockImplementation((path: string) => {
      if (path === '/v1/drivers/{id}') return profile;
      if (path === '/v1/drivers/{id}/assignments') {
        return reading({ assignments: [manual, tacho], total: 2, page: 1, pageSize: 25 });
      }
      return reading(detail);
    });
    let widget!: ReactTestRenderer;
    await act(async () => {
      widget = create(
        <ThemeProvider>
          <DriverScreen />
        </ThemeProvider>,
      );
    });
    const field = (label: string) => probe.fields.findLast((entry) => entry.label === label);
    await act(async () => {
      field('Name')?.onChangeText('Ada Typed');
    });
    await act(async () => {
      field('Employee number')?.onChangeText('E-TYPED');
    });
    await act(async () => {
      field('Tracking since')?.onChangeText('2026-04-02');
    });
    await act(async () => {
      probe.buttons.find((button) => button.label === 'Add manual assignment')?.onPress?.();
    });
    await act(async () => {
      probe.chips.findLast((chip) => chip.label === 'Vehicle')?.onChoose('v1');
    });
    await act(async () => {
      field('Began at')?.onChangeText('2026-04-03T08:00:00.000Z');
    });
    expect(field('Name')?.value).toBe('Ada Typed');
    expect(field('Employee number')?.value).toBe('E-TYPED');
    expect(field('Tracking since')?.value).toBe('2026-04-02');
    expect(field('Began at')?.value).toBe('2026-04-03T08:00:00.000Z');

    profile = { ...profile, error: 'Offline', cause: new ApiError(0, 'private network detail') };
    await act(async () => {
      widget.update(
        <ThemeProvider>
          <DriverScreen />
        </ThemeProvider>,
      );
    });
    expect(field('Name')?.value).toBe('Ada Typed');
    expect(field('Employee number')?.value).toBe('E-TYPED');
    expect(field('Tracking since')?.value).toBe('2026-04-02');
    expect(field('Began at')?.value).toBe('2026-04-03T08:00:00.000Z');
    expect(probe.chips.findLast((chip) => chip.label === 'Vehicle')?.chosen).toBe('v1');
    expect(probe.groups.some((group) => group.title === 'New manual assignment')).toBe(true);
    expect(probe.rows.some((row) => row.value === activeIdent.value)).toBe(true);
    const failedMarkup = JSON.stringify(widget.toJSON());
    expect(failedMarkup).toContain('The install could not be reached. Try again.');
    expect(failedMarkup).not.toContain('private network detail');
    expect(probe.preventRemove).toBe(true);

    profile = reading(detail);
    await act(async () => {
      widget.update(
        <ThemeProvider>
          <DriverScreen />
        </ThemeProvider>,
      );
    });
    expect(field('Name')?.value).toBe('Ada Typed');
    expect(field('Began at')?.value).toBe('2026-04-03T08:00:00.000Z');
    expect(JSON.stringify(widget.toJSON())).not.toContain('The install could not be reached.');

    probe.driverId = 'd2';
    profile = { ...profile, pending: true };
    await act(async () => {
      widget.update(
        <ThemeProvider>
          <DriverScreen />
        </ThemeProvider>,
      );
    });
    const changedRoute = JSON.stringify(widget.toJSON());
    expect(changedRoute).toContain('Finding the driver…');
    expect(changedRoute).not.toContain('Ada Typed');
    expect(changedRoute).not.toContain('private network detail');
    profile = reading({
      ...detail,
      driver: { ...driver, id: 'd2', name: 'Grace Driver', employeeNumber: 'G-2' },
    });
    await act(async () => {
      widget.update(
        <ThemeProvider>
          <DriverScreen />
        </ThemeProvider>,
      );
    });
    expect(field('Name')?.value).toBe('Grace Driver');
    expect(field('Employee number')?.value).toBe('G-2');
    expect(probe.poll).toHaveBeenCalledWith('/v1/drivers/{id}', {
      params: { id: 'd2' },
      resetOnKeyChange: true,
    });
    await act(async () => widget.unmount());
    vi.unstubAllGlobals();
  });

  it('marks a driver as left with only the changed status field', async () => {
    probe.allowed = ['drivers.read', 'drivers.write'];
    probe.send.mockResolvedValue({ ...driver, status: 'left' });
    show(<DriverPerson driver={driver} canWrite onChanged={vi.fn()} />);
    const mark = probe.buttons.find((button) => button.label === 'Mark as left');
    expect(mark).toBeDefined();
    mark?.onPress?.();
    await vi.waitFor(() => expect(probe.send).toHaveBeenCalledOnce());
    expect(probe.send).toHaveBeenCalledWith('patch', '/v1/drivers/{id}', {
      params: { id: 'd1' },
      body: { status: 'left' },
    });
  });

  it('executes repeated poll effects without resetting or looping a clean driver form', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    let widget: ReactTestRenderer;
    const render = (next: Driver) => <DriverPerson driver={next} canWrite onChanged={vi.fn()} />;
    const name = () => probe.fields.findLast((field) => field.label === 'Name');
    await act(async () => {
      widget = create(render(driver));
    });
    await act(async () => {
      widget.update(render(driver));
      widget.update(render({ ...driver }));
      widget.update(render({ ...driver }));
    });
    expect(name()?.value).toBe('Ada Driver');
    await act(async () => {
      name()?.onChangeText('Unsaved person');
    });
    expect(name()?.value).toBe('Unsaved person');
    expect(probe.preventRemove).toBe(true);
    await act(async () => {
      widget.update(render({ ...driver, name: 'Server person', status: 'left' }));
    });
    expect(name()?.value).toBe('Unsaved person');
    expect(probe.preventRemove).toBe(true);
    await act(async () => {
      name()?.onChangeText('Ada Driver');
    });
    await vi.waitFor(() => expect(name()?.value).toBe('Server person'));
    expect(probe.preventRemove).toBe(false);
    expect(probe.buttons.find((button) => button.label === 'Save')?.disabled).toBe(true);
    await act(async () => {
      widget.update(render({ ...driver, name: 'Server person', status: 'left' }));
    });
    expect(name()?.value).toBe('Server person');
    await act(async () => widget.unmount());
    vi.unstubAllGlobals();
  });

  it('shows a 400 refusal beside the still-present driver fields', () => {
    probe.allowed = ['drivers.read', 'drivers.write'];
    probe.errors['patch:/v1/drivers/{id}'] = 'A driver needs a name.';
    const markup = show(<DriverPerson driver={driver} canWrite onChanged={vi.fn()} />);
    expect(markup).toContain('A driver needs a name.');
    expect(probe.fields.map((field) => field.value)).toEqual(['Ada Driver', 'E-7', '2025-01-02']);
    expect(probe.buttons.some((button) => button.label === 'Save')).toBe(true);
  });

  it('keeps the returned validTo date when ending an identifier', async () => {
    const ended = { ...activeIdent, validTo: '2031-02-03T04:05:06.000Z' };
    probe.send.mockResolvedValue(ended);
    const onIdents = vi.fn();
    show(
      <DriverIdentifiers
        driverId="d1"
        idents={[activeIdent, endedIdent]}
        canWrite
        onIdents={onIdents}
      />,
    );
    const end = probe.buttons.find((button) => button.label === 'End');
    expect(end).toBeDefined();
    end?.onPress?.();
    await vi.waitFor(() => expect(probe.send).toHaveBeenCalledOnce());
    expect(probe.send).toHaveBeenCalledWith('post', '/v1/drivers/{id}/idents/{identId}/end', {
      params: { id: 'd1', identId: 'i1' },
    });
    await vi.waitFor(() => expect(onIdents).toHaveBeenCalledOnce());
    expect(onIdents.mock.calls[0]?.[0]).toEqual([ended, endedIdent]);
  });

  it('marks nonmanual assignments read-only and leaves manual rows editable', () => {
    probe.allowed = ['drivers.read', 'drivers.write'];
    show(<DriverAssignments driverId="d1" canWrite />);
    expect(probe.rows.find((entry) => entry.value === 'Tachograph · read-only')?.onPress).toBe(
      undefined,
    );
    expect(probe.rows.find((entry) => entry.value === 'Manual')?.onPress).toBeDefined();
    expect(probe.buttons.some((button) => button.label === 'Add manual assignment')).toBe(true);
  });

  it('shows erased, identifier and assignment times in the reader zone across midnight', () => {
    const instant = '2026-12-25T23:30:00.000Z';
    const reader = dateTime(instant, 'America/New_York');
    const phone = dateTime(instant);
    expect(reader).not.toBe(phone);
    const erased = show(
      <DriverPerson
        driver={{ ...driver, status: 'left', erasedAt: instant }}
        canWrite={false}
        onChanged={vi.fn()}
      />,
    );
    expect(erased).toContain(reader);
    expect(erased).not.toContain(phone);

    const identifiers = show(
      <DriverIdentifiers
        driverId="d1"
        idents={[
          { ...activeIdent, validFrom: instant },
          { ...endedIdent, validTo: instant },
        ]}
        canWrite={false}
        onIdents={vi.fn()}
      />,
    );
    expect(identifiers).toContain(`Current since ${reader}`);
    expect(identifiers).toContain(`Ended ${reader}`);
    expect(identifiers).not.toContain(phone);

    probe.poll.mockReturnValue(
      reading({
        assignments: [
          { ...manual, endedAt: instant },
          { ...tacho, beganAt: instant, endedAt: instant },
        ],
        total: 2,
        page: 1,
        pageSize: 25,
      }),
    );
    const assignments = show(<DriverAssignments driverId="d1" canWrite={false} />);
    expect(assignments).toContain(`${reader} – ${reader}`);
    expect(assignments).not.toContain(phone);
  });

  it('confirms erasure before one POST and adopts the returned erasedAt', async () => {
    const erased = {
      ...driver,
      name: 'Erased driver',
      status: 'left' as const,
      erasedAt: '2026-12-25T14:00:00.000Z',
    };
    probe.send.mockResolvedValue(erased);
    const onErased = vi.fn();
    show(<DriverErase driver={driver} onErased={onErased} />);
    probe.buttons.find((button) => button.label === 'Erase personal details')?.onPress?.();
    expect(probe.ask).toHaveBeenCalledOnce();
    const [, picks, then] = probe.ask.mock.calls[0] as [
      string,
      Array<{ label: string; destructive?: boolean }>,
      (at: number | null) => void,
    ];
    expect(picks).toContainEqual({ label: 'Erase personal details', destructive: true });
    then(null);
    then(1);
    expect(probe.send).not.toHaveBeenCalled();
    then(0);
    await vi.waitFor(() => expect(probe.send).toHaveBeenCalledOnce());
    expect(probe.send).toHaveBeenCalledWith('post', '/v1/drivers/{id}/erase', {
      params: { id: 'd1' },
    });
    await vi.waitFor(() => expect(onErased).toHaveBeenCalledWith(erased));
  });
});

describe('add driver form', () => {
  it('keeps the form open on cancel without sending anything', () => {
    const onCancel = vi.fn();
    const onAdded = vi.fn();
    show(<AddDriver onCancel={onCancel} onAdded={onAdded} />);
    expect(probe.fields.map((field) => field.label)).toEqual([
      'Name',
      'Employee number',
      'Tracking since',
    ]);
    probe.buttons.find((button) => button.label === 'Cancel')?.onPress?.();
    expect(probe.ask).not.toHaveBeenCalled();
    expect(probe.send).not.toHaveBeenCalled();
    expect(onCancel).toHaveBeenCalledOnce();
    expect(onAdded).not.toHaveBeenCalled();
  });
});

const UnsavedHarness = () => {
  useUnsavedChanges(true);
  return null;
};

describe('unsaved navigation', () => {
  it('asks first and continues only after the discard choice', () => {
    probe.ask.mockImplementation(
      (_title: string, _picks: unknown, then: (at: number | null) => void) => then(null),
    );
    renderToStaticMarkup(<UnsavedHarness />);
    expect(probe.preventRemove).toBe(true);
    const repeat = vi.fn();
    probe.preventCallback?.({ repeat });
    expect(probe.ask).toHaveBeenCalledOnce();
    expect(repeat).not.toHaveBeenCalled();

    probe.ask.mockImplementation(
      (_title: string, _picks: unknown, then: (at: number | null) => void) => then(0),
    );
    probe.preventCallback?.({ repeat });
    expect(repeat).toHaveBeenCalledOnce();
  });
});
