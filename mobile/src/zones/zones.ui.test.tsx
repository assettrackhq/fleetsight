import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { act, create } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api/client';
import { requestPath } from '@/api/fixtures';
import { navigationReads, screenReads } from '@/api/navigation.fixture';
import type { UnitGroup, Zone, ZoneGroup, ZoneVisits as ZoneVisitAnswer } from '@/api/schema';
import { ThemeProvider } from '@/theme';
import ZoneScreen from '../../app/(app)/(more)/more/zone/[id]';
import ZonesScreen from '../../app/(app)/(more)/more/zones';

const probe = vi.hoisted(() => ({
  rows: [] as Array<{
    title?: string;
    subtitle?: string;
    value?: string;
    icon?: string;
    trailing?: ReactNode;
    onPress?: () => void;
  }>,
  groups: [] as Array<{ title?: string; note?: string }>,
  buttons: [] as Array<{ label: string; onPress?: () => void; disabled?: boolean }>,
  chips: [] as Array<{
    label?: string;
    choices: Array<{ value: string; label: string }>;
    chosen: string | null;
    onChoose: (value: string | null) => void;
  }>,
  search: [] as Array<{ value: string; onChangeText: (value: string) => void }>,
  screen: [] as Array<Record<string, unknown>>,
  mapZones: [] as Zone[],
  mapFailed: false,
  poll: vi.fn(),
  load: vi.fn(),
  push: vi.fn(),
  replace: vi.fn(),
  zone: null as Zone | null,
  zones: [] as Zone[],
  unitGroups: [] as UnitGroup[],
  zoneGroups: [] as ZoneGroup[],
  visits: null as ZoneVisitAnswer | null,
  error: null as ApiError | null,
  currentId: 'fixture-port',
}));

const fixtureAnswer = <T,>(path: string): T => {
  const fixture = [...navigationReads, ...screenReads].find((entry) => requestPath(entry) === path);
  if (!fixture) throw new Error(`Missing fixture ${path}`);
  return fixture.answer as T;
};
const fixtureZones = fixtureAnswer<{ zones: Zone[] }>('/v1/zones').zones;
const fixtureUnitGroups = fixtureAnswer<{ groups: UnitGroup[] }>('/v1/unit-groups').groups;
const fixtureZoneGroups = fixtureAnswer<{ groups: ZoneGroup[] }>('/v1/zone-groups').groups;
const fixtureVisits = fixtureAnswer<ZoneVisitAnswer>('/v1/zones/fixture-yard/visits');

const reading = (data: unknown = null) => ({
  data,
  error: null,
  cause: null,
  loading: false,
  pending: false,
  reload: vi.fn(),
});

type Children = { children?: ReactNode };

vi.mock('@/api/hooks', () => ({
  useLoad: (...args: unknown[]) => probe.load(...args),
  usePoll: (...args: unknown[]) => probe.poll(...args),
  useWatching: () => true,
  useSend: () => ({ send: vi.fn(), busy: false, error: null }),
}));
vi.mock('@/api/session', () => ({
  useSession: () => ({
    base: 'https://fleet.example.com',
    lost: vi.fn(),
    measurement: { distance: 'km', speed: 'kmh', volume: 'l', temperature: 'c' },
    readerTimezone: 'UTC',
    organizationTimezone: 'UTC',
    phase: 'signedIn',
    me: null,
    trouble: null,
    retry: vi.fn(),
  }),
}));
vi.mock('@/map', () => ({
  ZoneMap: (props: { zone: Zone; fallback?: ReactNode }) => {
    probe.mapZones.push(props.zone);
    const mapText = 'Map';
    return props.fallback && probe.mapFailed ? <div>{props.fallback}</div> : <div>{mapText}</div>;
  },
}));
vi.mock('expo-router', () => ({
  Stack: {
    Screen: ({ options }: { options?: Record<string, unknown> }) => {
      if (options) probe.screen.push(options);
      return null;
    },
  },
  useLocalSearchParams: () => ({ id: probe.currentId }),
  useCanGoBack: () => false,
  router: { push: probe.push, replace: probe.replace, back: vi.fn() },
}));
vi.mock('@/lib/feel', () => ({
  feel: { select: vi.fn(), tap: vi.fn(), done: vi.fn(), refused: vi.fn() },
}));
vi.mock('react-native', () => ({
  View: ({ children, accessibilityLabel }: Children & { accessibilityLabel?: string }) => (
    <div data-label={accessibilityLabel}>{children}</div>
  ),
  Text: ({ children }: Children) => <span>{children}</span>,
  ScrollView: ({ children }: Children) => <div>{children}</div>,
  Pressable: ({ children }: Children) => <div>{children}</div>,
  TextInput: (props: object) => <input {...props} />,
  ActivityIndicator: () => <progress />,
  StyleSheet: { hairlineWidth: 0.5 },
  Platform: { OS: 'ios', select: ({ ios }: { ios: unknown }) => ios },
  useColorScheme: () => 'light',
}));
vi.mock('@/ui', () => {
  const box = ({ children }: Children) => <div>{children}</div>;
  return {
    Page: box,
    Inset: box,
    Row: box,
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
    Refusal: box,
    Empty: box,
    Busy: ({ label }: { label?: string }) => <span>{label}</span>,
    Txt: ({ children }: Children) => <span>{children}</span>,
    ListRow: (props: {
      title?: string;
      subtitle?: string;
      value?: string;
      icon?: string;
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
    Button: (props: { label: string; onPress?: () => void; disabled?: boolean }) => {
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
    Search: (props: { value: string; onChangeText: (value: string) => void }) => {
      probe.search.push(props);
      return <input value={props.value} readOnly />;
    },
  };
});

const show = (child: ReactNode) => renderToStaticMarkup(<ThemeProvider>{child}</ThemeProvider>);

beforeEach(() => {
  probe.rows.length = 0;
  probe.groups.length = 0;
  probe.buttons.length = 0;
  probe.chips.length = 0;
  probe.search.length = 0;
  probe.screen.length = 0;
  probe.mapZones.length = 0;
  probe.mapFailed = false;
  probe.error = null;
  probe.currentId = 'fixture-port';
  probe.zone = null;
  probe.zones = fixtureZones;
  probe.unitGroups = fixtureUnitGroups;
  probe.zoneGroups = fixtureZoneGroups;
  probe.visits = fixtureVisits;
  vi.clearAllMocks();
  probe.poll.mockImplementation((path: string) => {
    if (probe.error && path === '/v1/zones/{id}') {
      return { ...reading(), error: probe.error.message, cause: probe.error };
    }
    if (path === '/v1/zones') return reading({ zones: probe.zones });
    if (path === '/v1/zones/{id}') return reading(probe.zone);
    if (path === '/v1/unit-groups') return reading({ groups: probe.unitGroups });
    if (path === '/v1/zone-groups') return reading({ groups: probe.zoneGroups });
    if (path === '/v1/zones/{id}/visits') return reading(probe.visits);
    return reading();
  });
  probe.load.mockImplementation((path: string) => {
    if (path === '/v1/zone-groups') return reading({ groups: probe.zoneGroups });
    return reading();
  });
});

describe('Zones list in More', () => {
  it('lists name, description, units inside and colour dot, and filters by zone group', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    let widget: ReturnType<typeof create> | undefined;
    try {
      await act(async () => {
        widget = create(
          <ThemeProvider>
            <ZonesScreen />
          </ThemeProvider>,
        );
      });
      const text = JSON.stringify(widget?.toJSON());
      expect(text).toContain('Depot yard');
      expect(text).toContain('Parking apron beside the workshop');
      expect(text).toContain('Quay road');
      expect(text).toContain('Port apron');
      expect(text).toContain('No description');
      expect(text).toContain('2 inside');
      expect(text).toContain('1 inside');
      expect(text).toContain('Colour #007aff');
      expect(probe.chips.find((chip) => chip.label === 'Zone group')?.choices).toEqual([
        { value: 'fixture-zg-deliveries', label: 'Deliveries' },
      ]);
      expect(probe.rows.filter((row) => row.title)).toHaveLength(3);
      const before = probe.chips.find((chip) => chip.label === 'Zone group');
      probe.rows.length = 0;
      await act(async () => before?.onChoose('fixture-zg-deliveries'));
      expect(probe.rows.filter((row) => row.title).map((row) => row.title)).toEqual([
        'Depot yard',
        'Port apron',
      ]);
      const row = probe.rows.find((entry) => entry.title === 'Depot yard');
      row?.onPress?.();
      expect(probe.push).toHaveBeenCalledWith({
        pathname: '/more/zone/[id]',
        params: { id: 'fixture-yard' },
      });
    } finally {
      if (widget) await act(async () => widget?.unmount());
      vi.unstubAllGlobals();
    }
  });
  it('keeps the list usable and explains an offline failure', () => {
    probe.zones = fixtureZones;
    probe.poll.mockImplementation((path: string) =>
      path === '/v1/zones'
        ? {
            ...reading(),
            error: new ApiError(0, 'offline').message,
            cause: new ApiError(0, 'offline'),
          }
        : reading(path === '/v1/zone-groups' ? { groups: fixtureZoneGroups } : undefined),
    );
    const markup = show(<ZonesScreen />);
    expect(markup).toContain('The install could not be reached. Try again.');
    expect(probe.chips.find((chip) => chip.label === 'Zone group')?.choices).toHaveLength(1);
  });
});

describe('one zone and its visits', () => {
  it.each([
    {
      id: 'fixture-yard',
      shape: 'Circle',
      facts: 'Radius 180 m',
      text: 'Circle, radius 180 m',
      applies: 'Every unit',
      groups: 'Deliveries',
    },
    {
      id: 'fixture-road',
      shape: 'Line',
      facts: 'Width 24 m',
      text: 'Line, 24 m wide, 3 points',
      applies: 'Vans',
      groups: 'Not in a zone group',
    },
    {
      id: 'fixture-port',
      shape: 'Polygon',
      facts: '2 areas',
      text: 'Polygon, 2 areas, 1 hole, 11 points',
      applies: 'Vans, Trucks',
      groups: 'Deliveries',
    },
  ])('shows $shape details, map text equivalent and applied groups for $id', async (entry) => {
    probe.zone = fixtureZones.find((zone) => zone.id === entry.id) ?? null;
    probe.mapFailed = true;
    const markup = show(<ZoneScreen />);
    expect(markup).toContain(entry.shape);
    expect(markup).toContain(entry.facts);
    expect(markup).toContain(entry.text);
    expect(markup).toContain(entry.applies);
    expect(markup).toContain(entry.groups);
    expect(markup).toContain('The map is unavailable. The shape is still described below.');
    expect(probe.mapZones[0]?.id).toBe(entry.id);
    expect(probe.groups.some((group) => group.note?.includes('overlapping'))).toBe(true);
    expect(probe.groups.some((group) => group.note?.includes('started earlier'))).toBe(true);
    expect(markup).not.toMatch(/Edit zone|Delete zone|Draw zone|Add zone/);
  });

  it('shows colour, description, units inside and open/closed visits while staying read-only', () => {
    probe.zone = fixtureZones.find((zone) => zone.id === 'fixture-yard') ?? null;
    const markup = show(<ZoneScreen />);
    expect(markup).toContain('Depot yard');
    expect(markup).toContain('#007aff');
    expect(markup).toContain('Parking apron beside the workshop');
    expect(markup).toContain('2 inside');
    const open = probe.rows.find((row) => row.subtitle?.includes('Still inside'));
    expect(open?.value).toMatch(/so far$/);
    const closed = probe.rows.find(
      (row) => row.title === 'Evidence vehicle 2' && row.value && !row.value.endsWith('so far'),
    );
    expect(closed?.value).toBe('45 min');
    expect(probe.buttons.map((button) => button.label)).not.toEqual(
      expect.arrayContaining(['Edit zone', 'Delete zone', 'Draw zone', 'Add zone']),
    );
  });

  it('shows safe deleted record guidance with a working Back to the zone list', () => {
    probe.zone = fixtureZones[0] ?? null;
    probe.error = new ApiError(404, 'Secret path /var/lib/routly/zone');
    probe.poll.mockImplementation((path: string) => {
      if (path === '/v1/zones/{id}') {
        return { ...reading(), error: probe.error?.message, cause: probe.error };
      }
      return reading({ groups: probe.unitGroups });
    });
    const markup = show(<ZoneScreen />);
    expect(markup).toContain('This record is no longer available.');
    expect(markup).not.toContain('Secret path');
    probe.buttons.find((button) => button.label === 'Back')?.onPress?.();
    expect(probe.replace).toHaveBeenCalledWith({ pathname: '/more/zones' });
  });

  it('shows the safe offline message rather than a crash', () => {
    probe.zone = fixtureZones[0] ?? null;
    probe.error = new ApiError(0, 'offline');
    probe.poll.mockImplementation((path: string) => {
      if (path === '/v1/zones/{id}') {
        return { ...reading(), error: probe.error?.message, cause: probe.error };
      }
      return reading({ groups: probe.unitGroups });
    });
    const markup = show(<ZoneScreen />);
    expect(markup).toContain('The install could not be reached. Try again.');
    expect(markup).toContain('Back');
  });

  it('gates zone detail and visits on the requested id through pending and a new-id 404', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.useFakeTimers();
    const yard = fixtureZones.find((zone) => zone.id === 'fixture-yard') ?? null;
    const port = fixtureZones.find((zone) => zone.id === 'fixture-port') ?? null;
    const phases = { pending: false, missing: false };
    probe.currentId = 'fixture-yard';
    probe.poll.mockImplementation((path: string, options?: { params?: { id?: string } }) => {
      if (path === '/v1/zones') return reading({ zones: probe.zones });
      if (path === '/v1/unit-groups') return reading({ groups: probe.unitGroups });
      if (path === '/v1/zone-groups') return reading({ groups: probe.zoneGroups });
      if (path === '/v1/zones/{id}') {
        if (phases.missing && options?.params?.id === 'fixture-missing') {
          const missing = new ApiError(404, 'not found');
          return { ...reading(port), error: missing.message, cause: missing };
        }
        if (phases.pending && options?.params?.id === 'fixture-port') {
          // A hook keeps the old answer while the new request is pending.
          return { ...reading(yard), pending: true };
        }
        if (options?.params?.id === 'fixture-yard') return reading(yard);
        if (options?.params?.id === 'fixture-port') return reading(port);
        return reading();
      }
      if (path === '/v1/zones/{id}/visits') {
        if (options?.params?.id === 'fixture-yard') return reading(fixtureVisits);
        if (options?.params?.id === 'fixture-port')
          return reading({ visits: [], total: 0, page: 1, pageSize: 25 });
        return reading();
      }
      return reading();
    });
    let widget: ReturnType<typeof create> | undefined;
    try {
      await act(async () => {
        widget = create(
          <ThemeProvider>
            <ZoneScreen />
          </ThemeProvider>,
        );
      });
      let text = JSON.stringify(widget?.toJSON());
      expect(text).toContain('Depot yard');
      expect(text).toContain('Evidence vehicle 1');
      expect(probe.poll).toHaveBeenCalledWith(
        '/v1/zones/{id}/visits',
        expect.objectContaining({ params: { id: 'fixture-yard' } }),
      );

      probe.currentId = 'fixture-port';
      phases.pending = true;
      await act(async () => {
        widget?.update(
          <ThemeProvider>
            <ZoneScreen />
          </ThemeProvider>,
        );
      });
      text = JSON.stringify(widget?.toJSON());
      expect(text).toContain('Finding the zone…');
      expect(text).not.toContain('Depot yard');
      expect(text).not.toContain('Evidence vehicle 1');

      phases.pending = false;
      await act(async () => {
        widget?.update(
          <ThemeProvider>
            <ZoneScreen />
          </ThemeProvider>,
        );
      });
      text = JSON.stringify(widget?.toJSON());
      expect(text).toContain('Port apron');
      expect(text).not.toContain('Depot yard');
      expect(
        probe.poll.mock.calls.some(
          ([path, options]) =>
            path === '/v1/zones/{id}/visits' &&
            (options as { params?: { id?: string } } | undefined)?.params?.id === 'fixture-port',
        ),
      ).toBe(true);

      probe.currentId = 'fixture-missing';
      phases.missing = true;
      await act(async () => {
        widget?.update(
          <ThemeProvider>
            <ZoneScreen />
          </ThemeProvider>,
        );
      });
      text = JSON.stringify(widget?.toJSON());
      expect(text).toContain('This record is no longer available.');
      expect(text).not.toContain('Port apron');
      expect(text).not.toContain('Depot yard');
      expect(
        probe.poll.mock.calls.some(
          ([path, options]) =>
            path === '/v1/zones/{id}/visits' &&
            (options as { params?: { id?: string } } | undefined)?.params?.id === 'fixture-missing',
        ),
      ).toBe(false);
    } finally {
      if (widget) await act(async () => widget?.unmount());
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it('surfaces group read failures as unavailable rather than unknown memberships', () => {
    probe.zone = fixtureZones.find((zone) => zone.id === 'fixture-port') ?? null;
    const offline = new ApiError(0, 'offline');
    probe.poll.mockImplementation((path: string) => {
      if (path === '/v1/zones/{id}') return reading(probe.zone);
      if (path === '/v1/unit-groups' || path === '/v1/zone-groups') {
        return { ...reading(), error: offline.message, cause: offline };
      }
      return reading();
    });
    const failed = show(<ZoneScreen />);
    expect(failed).toContain('Unit groups unavailable');
    expect(failed).toContain('Zone groups unavailable');
    expect(failed).not.toContain('Unknown unit group');
    expect(failed).not.toContain('Unknown zone group');
    expect(failed).toContain('The install could not be reached. Try again.');

    probe.poll.mockImplementation((path: string) => {
      if (path === '/v1/zones/{id}') return reading(probe.zone);
      if (path === '/v1/unit-groups') {
        return { ...reading({ groups: probe.unitGroups }), error: offline.message, cause: offline };
      }
      if (path === '/v1/zone-groups') {
        return { ...reading({ groups: probe.zoneGroups }), error: offline.message, cause: offline };
      }
      return reading();
    });
    const retained = show(<ZoneScreen />);
    expect(retained).toContain('Vans, Trucks');
    expect(retained).toContain('Deliveries');
    expect(retained).toContain('The install could not be reached. Try again.');
  });
});

describe('visits empty and error states', () => {
  it('says when no visits match or none exist', () => {
    probe.zone = fixtureZones[0] ?? null;
    probe.visits = { visits: [], total: 0, page: 1, pageSize: 25 };
    const markup = show(<ZoneScreen />);
    expect(markup).toContain('No visits recorded yet.');
  });
});
