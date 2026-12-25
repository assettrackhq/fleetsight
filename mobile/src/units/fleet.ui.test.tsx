// Fleet screen composition: unit rows and map stay, refresh failures keep the last fleet marked
// old, and only settings.write offers the add-unit entry.
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fixtureUnit } from '@/api/navigation.fixture';
import type { Unit } from '@/api/schema';
import Fleet from '../../app/(app)/(fleet)/index';

const probe = vi.hoisted(() => ({
  allowed: [] as string[],
  taps: [] as { label?: string; onPress?: () => void }[],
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
  menus: [] as Array<{
    href: { pathname?: string; params?: Record<string, string> };
    items: Array<{ title: string; onPress?: () => void }>;
  }>,
  maps: [] as Array<{ units?: Unit[]; selectedId?: string | null }>,
  tiles: [] as Array<{ unit: Unit; live?: boolean }>,
  rows: [] as Array<{ unit: Unit }>,
  sections: [] as Array<{ title: string; data: Unit[] }>,
  screenOptions: [] as Array<Record<string, unknown>>,
  refresh: null as { onRefresh?: () => void } | null,
  push: vi.fn(),
  pull: vi.fn(),
  fleet: {
    data: null as unknown,
    error: null as string | null,
    cause: null as unknown,
    loading: false,
    pending: false,
    reload: () => {},
  },
  zones: {
    data: { zones: [] },
    error: null as string | null,
    cause: null as unknown,
    loading: false,
    pending: false,
    reload: () => {},
  },
}));
type Children = { children?: ReactNode };
type Reading = {
  data: unknown;
  error: string | null;
  cause: unknown;
  loading: boolean;
  pending: boolean;
  reload: () => void;
};
const reading = (overrides: Partial<Reading> = {}): Reading => ({
  data: null,
  error: null,
  cause: null,
  loading: false,
  pending: false,
  reload: vi.fn(),
  ...overrides,
});

vi.mock('@/api/hooks', () => ({
  useLoad: (path: string) => (path === '/v1/zones' ? probe.zones : reading()),
  usePoll: (path: string) => (path === '/v1/vehicles' ? probe.fleet : reading()),
}));
vi.mock('@/api/session', () => ({
  useSession: () => ({
    measurement: { distance: 'km', speed: 'kmh', volume: 'l', temperature: 'c' },
  }),
}));
vi.mock('@/api/access', () => ({
  useAccess: () => ({
    loading: false,
    error: null,
    answer: {
      role: probe.allowed.length ? 'operator' : 'viewer',
      allowed: probe.allowed,
      actions: probe.allowed,
    },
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
  router: { push: probe.push },
}));
vi.mock('@/flows/go', () => ({
  go: (href: unknown) => () => probe.push(href),
}));
vi.mock('@/lib/pull', () => ({
  usePull: () => ({ pulling: false, pull: probe.pull }),
}));
vi.mock('@/theme', () => ({
  GUTTER: 16,
  LIFT: {},
  RADIUS: { lg: 10 },
  SPACE: { xs: 4, sm: 8, md: 12, lg: 16, xxl: 32 },
  useTheme: () => ({ c: { card: '#fff' } }),
}));
vi.mock('@/map', () => ({
  FleetMap: (props: { units?: Unit[]; selectedId?: string | null }) => {
    probe.maps.push(props);
    const names = props.units?.map((unit) => unit.name).join(', ') ?? '';
    return <div>{['map', names].join(' ')}</div>;
  },
}));
vi.mock('@/media', () => ({
  UnitTile: (props: { unit: Unit; live?: boolean }) => {
    probe.tiles.push(props);
    return <div>{props.unit.name}</div>;
  },
}));
vi.mock('react-native', () => ({
  View: ({ children }: Children) => <div>{children}</div>,
  Pressable: ({ children }: Children) => <button type="button">{children}</button>,
  RefreshControl: (props: { onRefresh?: () => void }) => {
    probe.refresh = props;
    return null;
  },
  SectionList: ({
    sections = [],
    renderItem,
    renderSectionHeader,
    ListHeaderComponent,
    ListEmptyComponent,
    ListFooterComponent,
    refreshControl,
  }: {
    sections?: Array<{ key: string; title: string; data: Unit[] }>;
    renderItem?: (input: { item: Unit; index: number; section: unknown }) => ReactNode;
    renderSectionHeader?: (input: {
      section: { key: string; title: string; data: Unit[] };
    }) => ReactNode;
    ListHeaderComponent?: ReactNode;
    ListEmptyComponent?: ReactNode;
    ListFooterComponent?: ReactNode | (() => ReactNode);
    refreshControl?: ReactNode;
  }) => {
    probe.sections.splice(
      0,
      probe.sections.length,
      ...sections.map((section) => ({ title: section.title, data: section.data })),
    );
    return (
      <div>
        {ListHeaderComponent}
        {refreshControl}
        {sections.length > 0
          ? sections.map((section) => (
              <div key={section.key}>
                {renderSectionHeader?.({ section })}
                {section.data.map((item, index) => (
                  <div key={item.id}>{renderItem?.({ item, index, section })}</div>
                ))}
              </div>
            ))
          : ListEmptyComponent}
        {typeof ListFooterComponent === 'function' ? <ListFooterComponent /> : ListFooterComponent}
      </div>
    );
  },
  FlatList: ({
    data = [],
    renderItem,
    ListHeaderComponent,
    ListEmptyComponent,
    ListFooterComponent,
    refreshControl,
  }: {
    data?: Unit[];
    renderItem?: (input: { item: Unit; index: number }) => ReactNode;
    ListHeaderComponent?: ReactNode;
    ListEmptyComponent?: ReactNode;
    ListFooterComponent?: ReactNode | (() => ReactNode);
    refreshControl?: ReactNode;
  }) => (
    <div>
      {ListHeaderComponent}
      {refreshControl}
      {data.length > 0
        ? data.map((item, index) => <div key={item.id}>{renderItem?.({ item, index })}</div>)
        : ListEmptyComponent}
      {typeof ListFooterComponent === 'function' ? <ListFooterComponent /> : ListFooterComponent}
    </div>
  ),
  useWindowDimensions: () => ({ height: 800, width: 390, fontScale: 1 }),
}));
vi.mock('@/ui', () => ({
  Busy: ({ label }: { label: string }) => <span>{label}</span>,
  Chips: (props: {
    label?: string;
    choices: Array<{ value: string; label: string }>;
    chosen: string | null;
    onChoose: (value: string | null) => void;
  }) => {
    probe.chips.push(props);
    return <div>{props.choices.map((choice) => choice.label).join(' ')}</div>;
  },
  Empty: ({ children }: Children) => <div>{children}</div>,
  Glass: ({ children }: Children) => <div>{children}</div>,
  Icon: () => null,
  MenuLink: ({
    href,
    items,
    children,
  }: {
    href: { pathname?: string; params?: Record<string, string> };
    items: Array<{ title: string; onPress?: () => void }>;
    children: ReactNode;
  }) => {
    probe.menus.push({ href, items });
    return <div>{children}</div>;
  },
  orderedUnits: (units: Unit[]) => [...units],
  Refusal: ({ children }: Children) => <aside>{children}</aside>,
  RowDivider: () => null,
  Segments: (props: {
    label?: string;
    choices: Array<{ value: string; label: string }>;
    chosen: string;
    onChoose: (value: string) => void;
  }) => {
    probe.segments.push(props);
    return <div>{props.choices.map((choice) => choice.label).join(' ')}</div>;
  },
  Tap: ({ label, onPress, children }: Children & { label?: string; onPress?: () => void }) => {
    probe.taps.push({ label, onPress });
    return <div>{children}</div>;
  },
  TownsCredit: () => null,
  Txt: ({ children }: Children) => <span>{children}</span>,
  UnitRow: (props: { unit: Unit }) => {
    probe.rows.push(props);
    return <div>{props.unit.name}</div>;
  },
  unitMatches: (unit: Unit, needle: string) =>
    [unit.name, unit.plate, unit.model].some((field) =>
      (field ?? '').toLowerCase().includes(needle),
    ),
}));

const moving = (): Unit => ({
  ...fixtureUnit(1),
  id: 'u1',
  name: 'Van 1',
  plate: 'CI-1',
  status: 'moving',
  connected: true,
  lastSeenAt: '2026-12-25T05:59:00.000Z',
});
const parked = (): Unit => ({
  ...fixtureUnit(2),
  id: 'u2',
  name: 'Truck 2',
  plate: 'CI-2',
  model: 'Hauler',
  status: 'offline',
  connected: false,
  lastSeenAt: null,
});

const show = () => renderToStaticMarkup(<Fleet />);
const openHeader = () => {
  const options = probe.screenOptions.findLast((entry) => entry.title === 'Fleet');
  const right = options?.headerRight;
  if (typeof right === 'function') renderToStaticMarkup(right());
  return options;
};

beforeEach(() => {
  probe.allowed = ['settings.write'];
  probe.taps.length = 0;
  probe.segments.length = 0;
  probe.chips.length = 0;
  probe.menus.length = 0;
  probe.maps.length = 0;
  probe.tiles.length = 0;
  probe.rows.length = 0;
  probe.sections.length = 0;
  probe.screenOptions.length = 0;
  probe.refresh = null;
  probe.fleet = reading({ data: { vehicles: [moving(), parked()] } });
  vi.clearAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});

describe('Fleet permissions and preserved navigation', () => {
  it('offers Add unit with settings.write and keeps the existing header entries in order', () => {
    show();
    const options = openHeader();
    expect(probe.taps.map((tap) => tap.label)).toEqual([
      'Search units',
      'Add unit',
      'Drivers',
      'Account',
    ]);
    expect(options?.headerSearchBarOptions).toMatchObject({
      placeholder: 'Name, plate or model',
    });
    probe.taps.find((tap) => tap.label === 'Add unit')?.onPress?.();
    expect(probe.push).toHaveBeenCalledExactlyOnceWith({ pathname: '/unit/new' });
  });

  it('omits Add unit without settings.write while leaving search and other destinations', () => {
    probe.allowed = [];
    const markup = show();
    openHeader();
    expect(markup).toContain('Van 1');
    expect(probe.taps.map((tap) => tap.label)).toEqual(['Search units', 'Drivers', 'Account']);
  });

  it('keeps Map and Cameras, status filters, search, refresh and unit menus as before', async () => {
    let widget: ReactTestRenderer;
    await act(async () => {
      widget = create(<Fleet />);
    });
    expect(probe.segments.at(-1)?.label).toBe('How the fleet is shown');
    expect(probe.segments.at(-1)?.choices).toEqual([
      { value: 'map', label: 'Map' },
      { value: 'grid', label: 'Cameras' },
    ]);
    expect(probe.segments.at(-1)?.chosen).toBe('map');
    expect(probe.chips.at(-1)?.label).toBe('Show units that are');
    expect(probe.chips.at(-1)?.choices).toEqual([
      { value: 'moving', label: 'Moving 1' },
      { value: 'idle', label: 'Idle 0' },
      { value: 'stopped', label: 'Parked 0' },
      { value: 'offline', label: 'Offline 1' },
    ]);
    expect(probe.maps.at(-1)?.units?.map((unit) => unit.name)).toEqual(['Van 1', 'Truck 2']);
    expect(probe.sections.map((section) => section.title)).toEqual(['Moving', 'Offline']);
    expect(probe.refresh?.onRefresh).toBeTypeOf('function');
    probe.refresh?.onRefresh?.();
    expect(probe.pull).toHaveBeenCalledOnce();

    await act(async () => {
      probe.chips.at(-1)?.onChoose('offline');
    });
    expect(probe.maps.at(-1)?.units?.map((unit) => unit.name)).toEqual(['Truck 2']);
    await act(async () => {
      probe.chips.at(-1)?.onChoose(null);
    });

    const options = probe.screenOptions.findLast((entry) => entry.title === 'Fleet');
    const search = options?.headerSearchBarOptions as {
      onChangeText?: (event: { nativeEvent: { text: string } }) => void;
      onCancelButtonPress?: () => void;
    };
    await act(async () => {
      search.onChangeText?.({ nativeEvent: { text: 'Hauler' } });
    });
    expect(probe.maps.at(-1)?.units?.map((unit) => unit.name)).toEqual(['Truck 2']);
    await act(async () => {
      search.onChangeText?.({ nativeEvent: { text: 'missing' } });
    });
    expect(probe.maps.at(-1)?.units).toEqual([]);
    expect(probe.sections).toEqual([]);
    await act(async () => {
      search.onCancelButtonPress?.();
    });

    await act(async () => {
      probe.segments.at(-1)?.onChoose('grid');
    });
    expect(probe.tiles.map((tile) => tile.unit.name)).toContain('Van 1');
    expect(probe.tiles.map((tile) => tile.unit.name)).toContain('Truck 2');
    await act(async () => {
      probe.segments.at(-1)?.onChoose('map');
    });

    const unitMenu = probe.menus.findLast((menu) => menu.href.params?.id === 'u1');
    expect(unitMenu?.href).toEqual({ pathname: '/unit/[id]', params: { id: 'u1' } });
    expect(unitMenu?.items.map((item) => item.title)).toEqual([
      'Live',
      'Trips',
      'Find a moment',
      'Settings',
    ]);
    for (const item of unitMenu?.items ?? []) item.onPress?.();
    expect(probe.push.mock.calls.map(([href]) => href)).toEqual([
      { pathname: '/unit/[id]/live', params: { id: 'u1' } },
      { pathname: '/unit/[id]/track', params: { id: 'u1' } },
      { pathname: '/find', params: { unit: 'u1' } },
      { pathname: '/unit/[id]/settings', params: { id: 'u1' } },
    ]);
    await act(async () => widget.unmount());
  });
});

describe('Fleet retained, loading, empty, offline and error states', () => {
  it('keeps the last fleet on screen and marks it old when a refresh fails', () => {
    probe.fleet = reading({
      data: { vehicles: [moving(), parked()] },
      error: 'The install could not be reached.',
    });
    const markup = show();
    expect(markup).toContain('Van 1');
    expect(markup).toContain('Truck 2');
    expect(markup).toContain('The install could not be reached.');
    expect(markup).toContain('Showing the last fleet.');
    expect(probe.maps.at(-1)?.units).toHaveLength(2);
  });

  it('shows loading without the empty state or a retained list', () => {
    probe.fleet = reading({ loading: true });
    const markup = show();
    expect(markup).toContain('Asking the install for the fleet…');
    expect(markup).not.toContain('No units on this install yet.');
    expect(markup).not.toContain('Van 1');
  });

  it('shows the empty fleet state for a successful empty answer', () => {
    probe.fleet = reading({ data: { vehicles: [] } });
    const markup = show();
    expect(markup).toContain('No units on this install yet.');
    expect(markup).not.toContain('Showing the last fleet.');
  });

  it('shows an initial offline or server error without pretending the fleet is empty', () => {
    probe.fleet = reading({ error: 'The install could not be reached.' });
    const markup = show();
    expect(markup).toContain('The install could not be reached.');
    expect(markup).not.toContain('No units on this install yet.');
    expect(markup).not.toContain('Showing the last fleet.');
  });
});
