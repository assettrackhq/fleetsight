import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dayLabel, dayOf, dayWindow } from '@/lib/readerTime';
import Track from '../../app/(app)/(fleet)/unit/[id]/track';
import { TRIP } from './fixtures';

type Reading = {
  data: unknown;
  error: string | null;
  cause: unknown;
  loading: boolean;
  pending: boolean;
  reload: () => void;
};
type Row = { title: string; onPress?: () => void };
const probe = vi.hoisted(() => ({
  day: '2026-03-29',
  reads: {} as Record<string, Reading>,
  loads: [] as Array<{ path: string; options?: Record<string, unknown> }>,
  rows: [] as Row[],
  maps: [] as Array<{ points: unknown[] }>,
  keyed: {} as Record<string, Record<string, Reading>>,
  chips: [] as Array<{
    chosen: string | null;
    onChoose: (value: string | null) => void;
    choices: unknown[];
  }>,
  push: vi.fn(),
  setParams: vi.fn(),
}));
const reading = (data: unknown, overrides: Partial<Reading> = {}): Reading => ({
  data,
  error: null,
  cause: null,
  loading: false,
  pending: false,
  reload: vi.fn(),
  ...overrides,
});

vi.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useLocalSearchParams: () => ({ id: 'unit-1', day: probe.day }),
  router: { push: probe.push, setParams: probe.setParams },
}));
vi.mock('@/api/hooks', () => ({
  useLoad: (path: string, options?: Record<string, unknown>) => {
    probe.loads.push({ path, options });
    const query = (options?.query ?? {}) as { day?: string; from?: string };
    return probe.keyed[query.day ?? query.from ?? '']?.[path] ?? probe.reads[path] ?? reading(null);
  },
}));
vi.mock('@/api/session', () => ({
  useSession: () => ({
    measurement: { speed: 'kmh', distance: 'km', volume: 'l', temperature: 'c' },
    readerTimezone: 'Europe/Berlin',
  }),
}));
vi.mock('@/map', () => ({
  TrackMap: (props: { points: unknown[] }) => {
    probe.maps.push(props);
    return null;
  },
}));
vi.mock('react-native', () => ({
  ScrollView: ({ children }: { children?: ReactNode }) => <section>{children}</section>,
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/theme', () => ({
  GUTTER: 16,
  SPACE: { md: 12 },
}));
vi.mock('@/ui', () => ({
  Busy: ({ label }: { label: string }) => <section>{label}</section>,
  Chips: (props: {
    chosen: string | null;
    onChoose: (value: string | null) => void;
    choices: unknown[];
  }) => {
    probe.chips.push(props);
    return null;
  },
  Empty: ({ children }: { children?: ReactNode }) => <section>{children}</section>,
  Group: ({ children }: { children?: ReactNode }) => <section>{children}</section>,
  ListRow: (props: Row) => {
    probe.rows.push(props);
    return <button type="button">{props.title}</button>;
  },
  Refusal: ({ children }: { children?: ReactNode }) => <aside>{children}</aside>,
  TownsCredit: () => null,
  Txt: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));

const TRIPS = '/v1/vehicles/{id}/trips';
const TRACK = '/v1/vehicles/{id}/track';
const UNIT = '/v1/vehicles/{id}';
const show = () => renderToStaticMarkup(<Track />);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-03-30T12:00:00.000Z'));
  probe.day = '2026-03-29';
  probe.loads.length = 0;
  probe.rows.length = 0;
  probe.maps.length = 0;
  probe.keyed = {};
  probe.chips.length = 0;
  vi.clearAllMocks();
  probe.reads = {
    [TRIPS]: reading({ trips: [TRIP] }),
    [TRACK]: reading({
      points: [
        { at: '2026-03-27T22:45:00.000Z', lat: 52.5, lng: 13.4, speedKph: 0, ignition: true },
      ],
    }),
    [UNIT]: reading(null),
  };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});
afterEach(() => vi.useRealTimers());

describe('trip day navigation and states', () => {
  it('choosing a local day rereads it and opens a trip by begin, not interval ID', async () => {
    await act(async () => {
      create(<Track />);
    });
    await act(async () => probe.chips.at(-1)?.onChoose('2026-03-28'));
    expect(probe.setParams).toHaveBeenLastCalledWith({ day: '2026-03-28' });
    expect(probe.loads.filter((entry) => entry.path === TRIPS).at(-1)?.options).toEqual({
      params: { id: 'unit-1' },
      query: { day: '2026-03-28' },
      resetOnKeyChange: true,
    });
    await act(async () => probe.rows.at(-1)?.onPress?.());
    expect(probe.push).toHaveBeenCalledExactlyOnceWith({
      pathname: '/unit/[id]/trip',
      params: { id: 'unit-1', day: '2026-03-28', begin: TRIP.begin },
    });
    expect(JSON.stringify(probe.push.mock.calls)).not.toContain(TRIP.id);
  });

  it('has distinct empty-day and offline states', () => {
    probe.reads[TRIPS] = reading({ trips: [] });
    expect(show()).toContain('It did not move on this day.');
    probe.reads[TRIPS] = reading(null, { error: 'Cannot reach install' });
    const page = show();
    expect(page).toContain('Cannot reach install');
    expect(page).toContain('This day could not be read. Reconnect and try again.');
    expect(page).not.toContain('It did not move on this day.');
  });

  it('keeps a route failure separate from the successfully read day', () => {
    probe.reads[TRACK] = reading(null, { error: 'Track is offline' });
    const page = show();
    expect(page).toContain('Track is offline');
    expect(page).toContain('42 km · 6 min idling');
    expect(page).not.toContain('It did not move on this day.');
  });

  it('retains an event-linked day outside history through the real Track selection', async () => {
    const begin = '2026-02-28T23:45:00.000Z';
    probe.day = dayOf(new Date(begin), 'Europe/Berlin');
    probe.reads[TRIPS] = reading({ trips: [{ ...TRIP, begin }] });
    let screen!: ReactTestRenderer;
    await act(async () => {
      screen = create(<Track />);
    });
    expect(probe.day).toBe('2026-03-01');
    expect(probe.chips.at(-1)?.chosen).toBe(probe.day);
    expect(probe.chips.at(-1)?.choices).toContainEqual({
      value: probe.day,
      label: dayLabel(probe.day, 'Europe/Berlin'),
    });
    expect(probe.setParams).not.toHaveBeenCalled();
    expect(probe.loads.filter((entry) => entry.path === TRIPS).at(-1)?.options).toEqual({
      params: { id: 'unit-1' },
      query: { day: probe.day },
      resetOnKeyChange: true,
    });
    expect(probe.loads.filter((entry) => entry.path === TRACK).at(-1)?.options).toEqual({
      params: { id: 'unit-1' },
      query: dayWindow(probe.day, 'Europe/Berlin'),
      resetOnKeyChange: true,
    });
    await act(async () => probe.rows.at(-1)?.onPress?.());
    expect(probe.push).toHaveBeenCalledExactlyOnceWith({
      pathname: '/unit/[id]/trip',
      params: { id: 'unit-1', day: probe.day, begin },
    });
    await act(async () => {
      probe.day = '2026-03-29';
      screen.update(<Track />);
    });
    expect(probe.chips.at(-1)?.chosen).toBe('2026-03-29');
    await act(async () => screen.unmount());
  });

  it('does not show a successful day after its selected successor fails to load', async () => {
    let screen!: ReactTestRenderer;
    await act(async () => {
      screen = create(<Track />);
    });
    probe.keyed['2026-03-28'] = {
      [TRIPS]: reading(null, { error: 'Cannot read the next day' }),
    };
    probe.keyed[dayWindow('2026-03-28', 'Europe/Berlin').from] = {
      [TRACK]: reading(
        { points: [{ at: '2026-03-28T22:50:00.000Z', lat: 1, lng: 2 }] },
        {
          error: 'Cannot read the next route',
          pending: true,
        },
      ),
    };
    probe.rows.length = 0;
    probe.maps.length = 0;
    await act(async () => probe.chips.at(-1)?.onChoose('2026-03-28'));
    for (const path of [TRIPS, TRACK]) {
      expect(probe.loads.filter((entry) => entry.path === path).at(-1)?.options).toMatchObject({
        resetOnKeyChange: true,
      });
    }
    expect(probe.rows).toHaveLength(0);
    expect(probe.maps.at(-1)?.points).toEqual([]);
    const page = JSON.stringify(screen.toJSON());
    expect(page).toContain('Cannot read the next day');
    expect(page).toContain('This day could not be read. Reconnect and try again.');
    expect(page).not.toContain('11:45 PM');
    await act(async () => screen.unmount());
  });
});
