import type { ComponentType, ReactElement, ReactNode } from 'react';
import { useSyncExternalStore } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LIMITS } from '@/config/limits';
import type { FilterParams } from '@/events/query';
import { ThemeProvider } from '@/theme';
import EventScreen from '../../app/(app)/(queue)/events';

vi.hoisted(() => Object.assign(globalThis, { __DEV__: false, IS_REACT_ACT_ENVIRONMENT: true }));
const probe = vi.hoisted(() => ({
  search: {} as FilterParams,
  listeners: new Set<() => void>(),
  reads: [] as { path: string; options: Record<string, unknown> }[],
  setParams: vi.fn(),
  buttons: [] as { label?: string; onPress?: () => void }[],
  rows: [] as { title?: string; onPress?: () => void }[],
  asks: [] as { title: string; choose: (at: number | null) => void }[],
  segments: [] as { choices?: { value: string; label: string }[] }[],
  text: [] as { label?: string; value?: string; onChangeText?: (value: string) => void }[],
  answers: {
    counts: { new: 9, in_review: 3, action_needed: 2, done: 30 },
    events: { events: [], total: 0, page: 1 },
  },
}));

vi.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useLocalSearchParams: () =>
    useSyncExternalStore(
      (listener) => {
        probe.listeners.add(listener);
        return () => probe.listeners.delete(listener);
      },
      () => probe.search,
    ),
  router: {
    setParams: (next: FilterParams) => {
      probe.setParams(next);
      probe.search = { ...probe.search, ...next };
      for (const listener of probe.listeners) listener();
    },
  },
}));
vi.mock('@/api/access', () => ({
  useAccess: () => ({ can: () => true }),
  accessDecision: () => ({ message: null }),
}));
vi.mock('@/api/hooks', () => ({
  useLoad: (path: string) => ({
    data:
      path === '/v1/vehicles'
        ? {
            vehicles: [
              { id: 'u1', name: 'Van One', plate: 'VAN 1' },
              { id: 'u2', name: 'Van Two', plate: 'VAN 2' },
            ],
          }
        : path === '/v1/unit-groups'
          ? { groups: [{ id: 'g-ops', name: 'Operations' }] }
          : { users: [] },
    error: null,
  }),
  usePoll: (path: string, options: Record<string, unknown>) => {
    probe.reads.push({ path, options });
    return {
      data: path === '/v1/events/counts' ? probe.answers.counts : probe.answers.events,
      loading: false,
      pending: false,
      error: null,
      reload: vi.fn(),
    };
  },
}));
vi.mock('@/api/session', () => ({
  useSession: () => ({ me: { id: 'ours', name: 'Ours' }, readerTimezone: 'UTC' }),
}));
vi.mock('@/flows/review', () => ({
  useReview: () => ({ items: () => [], busy: false, error: null }),
}));
vi.mock('@/lib/feel', () => ({
  feel: { tap: vi.fn(), select: vi.fn(), done: vi.fn(), refused: vi.fn() },
}));
vi.mock('@/ui', async () => {
  const base = await vi.importActual<typeof import('@/ui')>('@/ui');
  return {
    ...base,
    Button: (props: { label?: string; onPress?: () => void }) => {
      probe.buttons.push(props);
      return <button type="button">{props.label}</button>;
    },
    ListRow: (props: { title?: string; onPress?: () => void }) => {
      probe.rows.push(props);
      return <div>{props.title}</div>;
    },
    RowField: (props: {
      label?: string;
      value?: string;
      onChangeText?: (value: string) => void;
    }) => {
      probe.text.push(props);
      return <div>{props.value}</div>;
    },
    Segments: (props: { choices?: { value: string; label: string }[] }) => {
      probe.segments.push(props);
      return <div>{props.choices?.map((choice) => choice.label).join(' ')}</div>;
    },
    ask: (title: string, _choices: { label: string }[], choose: (at: number | null) => void) => {
      probe.asks.push({ title, choose });
    },
  };
});
vi.mock('expo-symbols', () => ({ SymbolView: () => null }));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
vi.mock('expo-blur', () => ({
  BlurView: ({ children }: { children?: ReactNode }) => <>{children}</>,
}));
vi.mock('expo-glass-effect', () => ({
  GlassView: ({ children }: { children?: ReactNode }) => <>{children}</>,
  isLiquidGlassAvailable: () => false,
}));
vi.mock('react-native', () => ({
  Modal: ({ children }: { children?: ReactNode }) => <>{children}</>,
  ScrollView: ({ children }: { children?: ReactNode }) => <>{children}</>,
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Text: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
  TextInput: () => <input />,
  ActivityIndicator: () => null,
  NativeModules: {},
  NativeEventEmitter: vi.fn(),
  Animated: {
    Value: vi.fn(),
    timing: vi.fn(() => ({ start: vi.fn() })),
    View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  },
  Dimensions: { get: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }) },
  Platform: { OS: 'ios', select: ({ ios }: { ios: unknown }) => ios },
  AppState: { currentState: 'active', addEventListener: () => ({ remove: vi.fn() }) },
  Pressable: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  SectionList: ({
    ListHeaderComponent,
  }: {
    ListHeaderComponent?: ComponentType | ReactElement;
  }) => {
    const Header = ListHeaderComponent;
    return typeof Header === 'function' ? <Header /> : Header;
  },
  RefreshControl: () => null,
  StyleSheet: { create: (style: unknown) => style, hairlineWidth: 1 },
  useColorScheme: () => 'light',
}));

let renderer: ReactTestRenderer | undefined;
async function show() {
  await act(async () => {
    renderer = create(
      <ThemeProvider>
        <EventScreen />
      </ThemeProvider>,
    );
  });
}
async function press(label: string) {
  await act(async () => {
    probe.buttons
      .filter((button) => button.label === label)
      .at(-1)
      ?.onPress?.();
  });
}
async function row(title: string) {
  await act(async () => {
    probe.rows
      .filter((choice) => choice.title === title)
      .at(-1)
      ?.onPress?.();
  });
}
async function opening() {
  const filters = probe.buttons.filter((button) => button.label?.startsWith('Filters')).at(-1);
  if (!filters) throw new Error('Filter button not rendered');
  await act(async () => {
    filters.onPress?.();
  });
}
async function apply() {
  await press('Apply filters');
}
const query = (path: string) => {
  const asked = probe.reads.filter((read) => read.path === path).at(-1);
  if (!asked) throw new Error(`${path} not requested`);
  return asked.options.query as Record<string, string>;
};
const text = () => JSON.stringify(renderer?.toJSON());

beforeEach(() => {
  probe.search = {};
  for (const list of [probe.reads, probe.buttons, probe.rows, probe.asks, probe.text]) {
    list.length = 0;
  }
  probe.segments.length = 0;
  probe.setParams.mockReset();
});
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
});

describe('queue filters', () => {
  it('applies several units and a group into the URL, card request and counts', async () => {
    await show();
    await opening();
    await row('Van One');
    await row('Van Two');
    await row('Operations');
    await apply();
    expect(probe.search).toMatchObject({ units: ['u1', 'u2'], groups: ['g-ops'] });
    expect(query('/v1/events')).toMatchObject({
      review: 'new',
      units: 'u1,u2',
      groups: 'g-ops',
      page: '1',
    });
    expect(query('/v1/events/counts')).toMatchObject({ units: 'u1,u2', groups: 'g-ops' });
    expect(text()).toContain('Filters (2)');
  });

  it('keeps URL filters on cancel and clears them explicitly on reset', async () => {
    probe.search = { units: ['u1'], groups: ['g-ops'], severity: '2' };
    await show();
    await opening();
    await row('Van One');
    await row('Van Two');
    await press('Cancel');
    expect(query('/v1/events').units).toBe('u1');
    expect(query('/v1/events/counts').severity).toBe('2');
    await opening();
    await press('Clear filters');
    await act(async () => {
      probe.asks.at(-1)?.choose(0);
    });
    expect(query('/v1/events')).toEqual({
      review: 'new',
      page: '1',
      pageSize: String(LIMITS.pageSize),
    });
    expect(query('/v1/events/counts')).toEqual({});
  });

  it('preserves an open unchanged-route draft and replaces a singular unit link', async () => {
    probe.search = { unit: 'u1' };
    await show();
    await opening();
    await act(async () => {
      probe.text
        .filter((input) => input.label === 'Unit IDs')
        .at(-1)
        ?.onChangeText?.('u2');
    });
    await act(async () => {
      probe.text
        .filter((input) => input.label === 'Search')
        .at(-1)
        ?.onChangeText?.('yard');
    });
    await act(async () => {
      renderer?.update(
        <ThemeProvider>
          <EventScreen />
        </ThemeProvider>,
      );
    });
    // No composer text is lost while a neutral/background refresh creates equivalent filters.
    expect(probe.text.filter((input) => input.label === 'Unit IDs').at(-1)?.value).toBe('u2');
    expect(probe.text.filter((input) => input.label === 'Search').at(-1)?.value).toBe('yard');
    await apply();
    // Apply, not typing in the sheet, is what publishes durable route state.
    expect(probe.search).toMatchObject({ unit: undefined, units: ['u2'], q: 'yard' });
    expect(query('/v1/events').unit).toBeUndefined();
    expect(query('/v1/events')).toMatchObject({ units: 'u2', q: 'yard', review: 'new' });
  });

  it('preserves authoritative counts and filters one exact event type', async () => {
    probe.search = { type: 'camera_status_heartbeat', units: ['u1'] };
    await show();
    expect(probe.segments.at(-1)?.choices?.map((choice) => choice.label)).toEqual([
      'New 9',
      'Review 3',
      'Action 2',
      'Done 30',
    ]);
    await opening();
    await act(async () => {
      probe.text
        .filter((input) => input.label === 'Event type')
        .at(-1)
        ?.onChangeText?.('overspeed');
    });
    await apply();
    expect(query('/v1/events').type).toBe('overspeed');
    expect(query('/v1/events/counts').type).toBe('overspeed');
    expect(query('/v1/events/counts').review).toBeUndefined();
  });
});
