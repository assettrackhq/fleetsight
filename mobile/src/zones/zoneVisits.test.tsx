import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ZoneVisit, ZoneVisits as ZoneVisitAnswer } from '@/api/schema';
import { dayWindow } from '@/lib/format';
import { ThemeProvider } from '@/theme';
import { ZoneVisits } from './ZoneVisits';

const probe = vi.hoisted(() => ({
  chips: [] as Array<{
    label?: string;
    choices: Array<{ value: string; label: string }>;
    chosen: string | null;
    onChoose: (value: string | null) => void;
  }>,
  search: [] as Array<{ value: string; onChangeText: (value: string) => void }>,
  rows: [] as Array<{ title?: string; subtitle?: string; value?: string }>,
  buttons: [] as Array<{ label: string; onPress?: () => void; disabled?: boolean }>,
  groups: [] as Array<{ title?: string; note?: string }>,
  lost: vi.fn(),
}));
const callMock = vi.hoisted(() => vi.fn());

const open: ZoneVisit = {
  unitId: 'u1',
  unitName: 'Ada unit',
  zoneId: 'z1',
  zoneName: 'Yard',
  enteredAt: '2026-12-25T05:30:00.000Z',
  leftAt: null,
  dwellS: 1800,
};
const closed: ZoneVisit = {
  unitId: 'u2',
  unitName: 'Bert unit',
  zoneId: 'z1',
  zoneName: 'Yard',
  enteredAt: '2026-12-25T03:00:00.000Z',
  leftAt: '2026-12-25T03:45:00.000Z',
  dwellS: 2700,
};
const NOW = Date.parse('2026-12-25T06:00:00.000Z');

type Children = { children?: ReactNode };

vi.hoisted(() => Object.assign(globalThis, { __DEV__: false }));
vi.mock('@/api/client', async (original) => ({
  ...(await original<typeof import('@/api/client')>()),
  call: (...args: unknown[]) => callMock(...args),
}));
vi.mock('@/api/session', () => ({
  useSession: () => ({
    base: 'https://fleet.example.com',
    lost: probe.lost,
    readerTimezone: 'Europe/Berlin',
    measurement: { distance: 'km', speed: 'kmh', volume: 'l', temperature: 'c' },
    organizationTimezone: 'UTC',
  }),
}));
vi.mock('expo-router', () => ({
  useFocusEffect: vi.fn(),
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
  AppState: { currentState: 'active', addEventListener: () => ({ remove: vi.fn() }) },
}));
vi.mock('@/ui', () => {
  const box = ({ children }: Children) => <div>{children}</div>;
  return {
    Group: ({ title, note, children }: Children & { title?: string; note?: string }) => {
      probe.groups.push({ title, note });
      return (
        <section>
          {title}
          {children}
        </section>
      );
    },
    Row: box,
    Busy: ({ label }: { label?: string }) => <span>{label}</span>,
    Empty: box,
    Refusal: box,
    ListRow: (props: { title?: string; subtitle?: string; value?: string }) => {
      probe.rows.push(props);
      return (
        <div>
          {props.title}
          {props.subtitle}
          {props.value}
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

beforeEach(() => {
  probe.chips.length = 0;
  probe.search.length = 0;
  probe.rows.length = 0;
  probe.buttons.length = 0;
  probe.groups.length = 0;
  vi.clearAllMocks();
});

describe('ZoneVisits live query', () => {
  it('cancels the old query when a filter changes, pages with the same window, and shows open elapsed time', async () => {
    const pending = () => new Promise<ZoneVisitAnswer>(() => {});
    const answer: ZoneVisitAnswer = {
      visits: [open, closed],
      total: 30,
      page: 1,
      pageSize: 25,
    };
    let respond: () => Promise<ZoneVisitAnswer> = pending;
    callMock.mockImplementation(() => respond());
    let widget: ReactTestRenderer;
    await act(async () => {
      widget = create(
        <ThemeProvider>
          <ZoneVisits zoneId="z1" now={NOW} />
        </ThemeProvider>,
      );
    });
    expect(callMock).toHaveBeenCalledTimes(1);
    expect(callMock.mock.calls[0]?.[2]).toBe('/v1/zones/{id}/visits');
    expect(callMock.mock.calls[0]?.[3]).toEqual({
      params: { id: 'z1' },
      query: { page: '1', pageSize: '25' },
      signal: expect.anything(),
    });
    const firstSignal = callMock.mock.calls[0]?.[3].signal as AbortSignal;

    const dayChip = probe.chips.find((chip) => chip.label === 'Day');
    const day = dayChip?.choices[0]?.value;
    if (!day) throw new Error('Expected a day choice');
    await act(async () => {
      dayChip?.onChoose(day);
    });
    expect(firstSignal.aborted).toBe(true);
    expect(callMock).toHaveBeenCalledTimes(2);
    const window = dayWindow(day, 'Europe/Berlin');
    expect(callMock.mock.calls[1]?.[3].query).toEqual({
      page: '1',
      pageSize: '25',
      from: window.from,
      to: window.to,
    });
    const secondSignal = callMock.mock.calls[1]?.[3].signal as AbortSignal;

    respond = () => Promise.resolve(answer);
    await act(async () => {
      probe.search[probe.search.length - 1]?.onChangeText(' Ada ');
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(secondSignal.aborted).toBe(true);
    expect(callMock).toHaveBeenCalledTimes(3);
    expect(callMock.mock.calls[2]?.[3].query).toEqual({
      page: '1',
      pageSize: '25',
      from: window.from,
      to: window.to,
      q: 'Ada',
    });
    const openRow = probe.rows.find((row) => row.title === 'Ada unit');
    expect(openRow?.subtitle).toContain('Still inside');
    expect(openRow?.value).toBe('30 min so far');
    const closedRow = probe.rows.find((row) => row.title === 'Bert unit');
    expect(closedRow?.value).toBe('45 min');
    expect(probe.groups.some((group) => group.note?.includes('overlapping'))).toBe(true);

    respond = pending;
    await act(async () => {
      probe.buttons.find((button) => button.label === 'Next page')?.onPress?.();
    });
    expect(callMock).toHaveBeenCalledTimes(4);
    expect(callMock.mock.calls[3]?.[3].query).toEqual({
      page: '2',
      pageSize: '25',
      from: window.from,
      to: window.to,
      q: 'Ada',
    });
    await act(async () => {
      widget.unmount();
    });
  });
});
