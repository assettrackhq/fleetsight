// Real screen composition, rendered without loading Expo's native shells.

import type { ComponentProps, ReactNode } from 'react';
import { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api/client';
import { fixtureUnit } from '@/api/navigation.fixture';
import type { MediaItem, SavedReport, Unit } from '@/api/schema';
import { placed } from '@/domain/meta';
import { dateTime } from '@/lib/format';
import Find from '../../app/(app)/(find)/find';
import UnitScreen from '../../app/(app)/(fleet)/unit/[id]/index';
import About from '../../app/(app)/(more)/more/about';
import DriverScreen from '../../app/(app)/(more)/more/driver/[id]';
import Help from '../../app/(app)/(more)/more/help';
import EventScreen from '../../app/(app)/(queue)/event/[id]';
import MediaScreen from '../../app/(app)/(videos)/media/[id]';
import Videos from '../../app/(app)/(videos)/videos';
import { Finding, SearchSections } from './Finding';
import { type SearchHits, searchIdle } from './reader';

vi.hoisted(() => Object.assign(globalThis, { __DEV__: false, IS_REACT_ACT_ENVIRONMENT: true }));
vi.mock('@/theme', () => ({
  GUTTER: 16,
  SPACE: { xs: 4, sm: 6, md: 8, lg: 16, xl: 24, xxl: 40 },
  useTheme: () => ({ c: { card: 'white' } }),
}));
const probe = vi.hoisted(() => ({
  rows: [] as { title?: string; subtitle?: ReactNode; onPress?: () => void }[],
  buttons: [] as { label: string; onPress?: () => void; disabled?: boolean }[],
  open: vi.fn(),
  replace: vi.fn(),
  back: vi.fn(),
  load: vi.fn(),
  poll: vi.fn(),
  readerTimezone: null as string | null,
  find: null as ReturnType<typeof import('@/search/passageState').usePassage> | null,
  params: {} as Record<string, string>,
  shelves: [] as string[],
}));
type Children = { children?: ReactNode };
type ListRowProps = ComponentProps<typeof import('@/ui')['ListRow']>;
type ButtonProps = ComponentProps<typeof import('@/ui')['Button']>;

vi.mock('@/search/passageState', () => ({
  usePassage: () => probe.find,
}));
vi.mock('@/api/hooks', () => ({
  useLoad: probe.load,
  usePoll: probe.poll,
  useSend: () => ({ send: vi.fn(), busy: false, error: null }),
}));
vi.mock('@/api/session', () => ({
  useSession: () => ({
    base: 'https://fleet.example.com',
    lost: vi.fn(),
    measurement: 'metric',
    readerTimezone: probe.readerTimezone,
  }),
}));
vi.mock('@/api/access', () => ({
  useAccess: () => ({ can: () => true, error: null, answer: null, loading: false }),
}));
vi.mock('expo-constants', () => ({
  default: {
    nativeAppVersion: '2.4.1',
    nativeBuildVersion: '19',
    expoConfig: {
      version: '2.4.0',
      runtimeVersion: { policy: 'appVersion' },
      ios: { buildNumber: '18' },
      extra: { legalNotice: 'Routly Mobile\nApache License 2.0\nAssetTrack HQ attribution' },
    },
  },
}));
vi.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useLocalSearchParams: () => ({ id: 'secret-record-id', ...probe.params }),
  useCanGoBack: () => false,
  router: { back: probe.back, replace: probe.replace },
}));
vi.mock('react-native', () => ({
  View: 'div',
  Text: 'span',
  ScrollView: 'div',
  FlatList: ({ ListHeaderComponent: header }: { ListHeaderComponent?: ReactNode }) => (
    <div>{header}</div>
  ),
  RefreshControl: () => null,
  Pressable: 'button',
  TextInput: 'input',
  ActivityIndicator: 'progress',
  Platform: { OS: 'ios', select: ({ ios }: { ios: unknown }) => ios },
  StyleSheet: { hairlineWidth: 0.5 },
  useColorScheme: () => 'light',
  Linking: { openURL: probe.open },
}));
vi.mock('expo-haptics', () => ({
  selectionAsync: vi.fn(),
  impactAsync: vi.fn(),
  notificationAsync: vi.fn(),
  ImpactFeedbackStyle: { Light: 'light' },
  NotificationFeedbackType: { Success: 'success', Error: 'error' },
}));
vi.mock('expo-file-system', () => ({ File: vi.fn(), Paths: { cache: {} } }));
vi.mock('expo-sharing', () => ({ isAvailableAsync: vi.fn(), shareAsync: vi.fn() }));
vi.mock('@/map', () => ({ FleetMap: () => null, TrackMap: () => null, PlaceMap: () => null }));
vi.mock('@/media', () => ({
  Clip: () => null,
  LiveView: () => null,
  usePullClip: () => ({ pull: vi.fn(), asked: false, error: null }),
  useShareLink: () => ({ share: vi.fn(), error: null }),
}));
vi.mock('@/ui/event', () => ({ Thread: () => null }));
vi.mock('@/flows/access', () => ({ RequireAction: ({ children }: Children) => children }));
vi.mock('@/flows/go', () => ({ go: () => vi.fn() }));
vi.mock('@/flows/review', () => ({
  useReview: () => ({ choose: vi.fn(), busy: false, error: null }),
}));
vi.mock('@/flows/speed', () => ({
  useSpeedAround: () => ({ values: [], mark: null, error: null }),
}));
vi.mock('@/ui', () => ({
  Page: ({ children }: Children) => <main>{children}</main>,
  Group: ({ title, note, children }: Children & { title?: string; note?: string }) => (
    <section>
      {title}
      {children}
      {note}
    </section>
  ),
  Inset: ({ children }: Children) => <div>{children}</div>,
  Refusal: ({ children }: Children) => <div>{children}</div>,
  Busy: ({ label }: { label: string }) => <span>{label}</span>,
  Empty: ({ children }: Children) => <div>{children}</div>,
  ListRow: (props: ListRowProps) => {
    probe.rows.push(props);
    return (
      <div>
        {props.title}
        {props.subtitle}
        {props.value}
      </div>
    );
  },
  Button: (props: ButtonProps) => {
    probe.buttons.push(props);
    return <button type="button">{props.label}</button>;
  },
  Txt: ({ children }: Children) => <span>{children}</span>,
  Segments: ({ chosen }: { chosen: string }) => {
    probe.shelves.push(chosen);
    return null;
  },
  Field: () => null,
  Search: () => null,
  RowDivider: () => null,
  Thread: () => null,
  TownsCredit: () => null,
  Icon: () => null,
  Tap: ({ children }: Children) => <span>{children}</span>,
  Row: ({ children }: Children) => <div>{children}</div>,
  Pill: () => null,
  Card: ({ children }: Children) => <div>{children}</div>,
  Frame: ({ children }: Children) => <div>{children}</div>,
  Bars: () => null,
  ask: vi.fn(),
}));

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
  probe.buttons.length = 0;
  probe.readerTimezone = null;
  probe.params = {};
  probe.shelves.length = 0;
  vi.clearAllMocks();
  probe.load.mockReturnValue(reading());
  probe.poll.mockReturnValue(reading());
});

describe('passage Find controls', () => {
  async function renderFind(only: string | undefined, cancelled = false) {
    probe.find = {
      only,
      cancelled,
      draft: {
        place: 'Office',
        coordinates: '36.7, -4.4',
        radius: '250',
        day: '',
        hour: '12',
        before: 30,
        after: 30,
      },
      place: { isTown: true, lat: 36.7, lon: -4.4 },
      units: { ...reading(), data: { vehicles: [fixtureUnit(1)] } },
      read: reading(),
      selected: only ? [only] : [],
      toggle: vi.fn(),
      question: null,
      current: null,
      onScroll: vi.fn(),
      rememberScroll: vi.fn(),
    } as unknown as NonNullable<typeof probe.find>;
    let tree!: ReactTestRenderer;
    await act(async () => {
      tree = create(<Find />);
    });
    return tree;
  }

  it('explains a fixed-unit route and disables selectors that cannot change it', async () => {
    const unit = fixtureUnit(1);
    const tree = await renderFind(unit.id);
    expect(probe.buttons.find(({ label }) => label === `Deselect ${unit.name}`)?.disabled).toBe(
      true,
    );
    expect(JSON.stringify(tree.toJSON())).toContain('This route searches only this unit');
    expect(JSON.stringify(tree.toJSON())).not.toContain('If none are selected');
    await act(async () => tree.unmount());
  });

  it('keeps unit selection available on an unrestricted Find', async () => {
    const unit = fixtureUnit(1);
    const tree = await renderFind(undefined);
    const select = probe.buttons.find(({ label }) => label === `Select ${unit.name}`);
    expect(select?.disabled).toBe(false);
    expect(JSON.stringify(tree.toJSON())).toContain('If none are selected');
    expect(JSON.stringify(tree.toJSON())).not.toContain('This route searches only this unit');
    select?.onPress?.();
    expect(probe.find?.toggle).toHaveBeenCalledWith(unit.id);
    await act(async () => tree.unmount());
  });

  it('renders a cancelled search message only once in the composed screen', async () => {
    const tree = await renderFind(undefined, true);
    expect(JSON.stringify(tree.toJSON()).match(/Search cancelled/g)).toHaveLength(1);
    await act(async () => tree.unmount());
  });
});

describe('grouped results', () => {
  it('renders retained rows, independent retry and paging, and noninteractive Saved Reports', () => {
    const state = searchIdle();
    state.units = {
      ...state.units,
      answered: true,
      rows: [{ id: 'u1', name: 'North van', plate: 'N-1', ident: 'nv1' } as Unit],
    };
    state.events = { ...state.events, answered: true, error: 'The install could not be reached.' };
    state.media = {
      ...state.media,
      answered: true,
      more: true,
      rows: [{ id: 'm1', title: 'Depot clip', startedAt: '2026-01-01T00:00:00Z' } as MediaItem],
    };
    state.reports = {
      ...state.reports,
      answered: true,
      rows: [{ id: 'r1', name: 'Fuel report', lastRunAt: null } as SavedReport],
    };
    const retry = vi.fn();
    const more = vi.fn();
    const markup = renderToStaticMarkup(
      <SearchSections
        groups={['units', 'events', 'media', 'reports']}
        state={state}
        retry={retry}
        more={more}
      />,
    );
    expect(markup).toContain('North van');
    expect(markup).toContain('Depot clip');
    expect(markup).toContain('Fuel report');
    expect(markup).toContain('Retry Events search');
    expect(markup).toContain('Load more Media');
    expect(markup).toContain('up to 50 results');
    probe.rows.find(({ title }) => title === 'Retry Events search')?.onPress?.();
    probe.rows.find(({ title }) => title === 'Load more Media')?.onPress?.();
    expect(retry).toHaveBeenCalledWith('events');
    expect(more).toHaveBeenCalledWith('media');
    expect(probe.rows.find(({ title }) => title === 'Fuel report')?.onPress).toBeUndefined();
  });

  it('shows event, media and report times in the reader zone across midnight', () => {
    probe.readerTimezone = 'America/New_York';
    const instant = '2026-12-25T23:30:00.000Z';
    const reader = dateTime(instant, probe.readerTimezone);
    const phone = dateTime(instant);
    expect(reader).not.toBe(phone);
    const state = searchIdle();
    state.events = {
      ...state.events,
      answered: true,
      rows: [
        {
          event: { id: 'e1', type: 'speeding', occurredAt: instant, ident: 'e-ident' },
          vehicleName: 'North van',
        },
      ] as SearchHits['events'],
    };
    state.media = {
      ...state.media,
      answered: true,
      rows: [{ id: 'm1', title: 'Depot clip', startedAt: instant } as MediaItem],
    };
    state.reports = {
      ...state.reports,
      answered: true,
      rows: [{ id: 'r1', name: 'Fuel report', lastRunAt: instant } as SavedReport],
    };
    const markup = renderToStaticMarkup(
      <SearchSections
        groups={['events', 'media', 'reports']}
        state={state}
        retry={vi.fn()}
        more={vi.fn()}
      />,
    );
    expect(markup).toContain(reader);
    expect(markup).not.toContain(phone);
    expect(probe.rows.map((row) => row.subtitle)).toEqual([reader, reader, `Last run ${reader}`]);
  });

  it('renders the real empty Search screen without a driver suggestion', () => {
    expect(renderToStaticMarkup(<Finding />)).toContain('fleet records your role can read');
  });
});

describe('mounted Videos shelf navigation', () => {
  it('opens the requested Pulled shelf on an existing mounted screen', async () => {
    probe.params = { shelf: 'saved' };
    let mounted: ReactTestRenderer | undefined;
    await act(async () => {
      mounted = create(<Videos />);
    });
    expect(probe.shelves[0]).toBe('saved');
    probe.params = { shelf: 'pulled' };
    await act(async () => {
      mounted?.update(<Videos />);
    });
    expect(probe.shelves.at(-1)).toBe('pulled');
    await act(async () => {
      mounted?.unmount();
    });
  });
});

describe('public Help and About screens', () => {
  it('shows public support data and actual native versions, and opens public documentation', () => {
    probe.load.mockReturnValue(
      reading({
        name: 'Example fleet',
        supportEmail: 'support@example.com',
        supportUrl: 'https://example.com/help',
        privacyUrl: 'https://example.com/privacy',
        termsUrl: 'https://example.com/terms',
      }),
    );
    const help = renderToStaticMarkup(<Help />);
    expect(help).toContain('Example fleet');
    expect(help).toContain('support@example.com');
    expect(help).toContain('2.4.1');
    expect(help).toContain('19');
    expect(help).toContain('appVersion');
    expect(help).toContain('https://fleet.example.com');
    probe.rows.find(({ title }) => title === 'Documentation')?.onPress?.();
    expect(probe.open).toHaveBeenCalledWith(
      'https://github.com/assettrackhq/routly/blob/main/README.md',
    );
    const about = renderToStaticMarkup(<About />);
    expect(about).toContain('Apache License 2.0');
    expect(about).toContain('AssetTrack HQ attribution');
    expect(about).toContain('2.4.1');
    expect(about).toContain('19');
  });
});

describe('newly added unit without a report', () => {
  it('reads as never reported and stays off the map until it has a position', () => {
    const fresh: Unit = {
      ...fixtureUnit(1),
      id: 'secret-record-id',
      status: 'offline',
      position: { latitude: 0, longitude: 0, speed: 0, direction: 0, satellites: 0 },
      address: null,
      lastSeenAt: null,
      lastActiveAt: null,
      connected: false,
      fix: false,
      cameraChannels: null,
      cameraHealth: { status: 'no_data', reasons: [] },
      zones: [],
    };
    probe.poll.mockImplementation((path: string) =>
      path === '/v1/vehicles/{id}' ? reading(fresh) : reading({ sensors: [] }),
    );
    const markup = renderToStaticMarkup(<UnitScreen />);
    expect(markup).toContain('This unit has not reported yet.');
    expect(markup).toContain('Last seen');
    expect(markup).toContain('never');
    expect(markup).not.toContain('No address for the last fix.');
    expect(placed(fresh)).toBe(false);
    expect(
      placed({ ...fresh, position: { ...fresh.position, latitude: 36.7, longitude: -4.5 } }),
    ).toBe(true);
  });
});

describe('terminal record links', () => {
  it.each([
    [UnitScreen, 403, 'Your role does not allow this record.', '/'],
    [EventScreen, 404, 'This record is no longer available.', '/events'],
    [MediaScreen, 410, 'This media has expired and is no longer available.', '/videos'],
    [DriverScreen, 403, 'Your role does not allow this record.', '/more'],
  ])('keeps a safe message and working Back for %s', (Screen, status, message, fallback) => {
    const failure = {
      ...reading(),
      error: `Secret name ${status} at /var/lib/routly/private`,
      cause: new ApiError(status, `Secret name ${status} at /var/lib/routly/private`),
    };
    probe.load.mockReturnValue(failure);
    probe.poll.mockReturnValue(failure);
    const markup = renderToStaticMarkup(<Screen />);
    expect(markup).toContain(message);
    expect(markup).toContain('Back');
    expect(markup).not.toContain('Secret name');
    expect(markup).not.toContain('secret-record-id');
    probe.buttons.find(({ label }) => label === 'Back')?.onPress?.();
    expect(probe.replace).toHaveBeenCalledWith({ pathname: fallback });
  });
});
