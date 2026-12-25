import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { act, create } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
  chips: [] as Array<{ chosen: string | null; onChoose: (value: string | null) => void }>,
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
    return probe.reads[path] ?? reading(null);
  },
}));
vi.mock('@/api/session', () => ({
  useSession: () => ({
    measurement: { speed: 'kmh', distance: 'km', volume: 'l', temperature: 'c' },
    readerTimezone: 'Europe/Berlin',
  }),
}));
vi.mock('@/map', () => ({ TrackMap: () => null }));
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
  probe.chips.length = 0;
  vi.clearAllMocks();
  probe.reads = {
    [TRIPS]: reading({ trips: [TRIP] }),
    [TRACK]: reading({ points: [] }),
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
});
