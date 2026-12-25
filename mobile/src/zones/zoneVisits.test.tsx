import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api/client';
import type { ZoneVisit, ZoneVisits as ZoneVisitAnswer } from '@/api/schema';
import { LIMITS } from '@/config/limits';
import { dateTime, dayWindow, time } from '@/lib/format';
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

afterEach(() => {
  vi.useRealTimers();
});

describe('ZoneVisits live query', () => {
  it('cancels the old query when a filter changes, pages with the same window, and shows open elapsed time', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const pending = () => new Promise<ZoneVisitAnswer>(() => {});
    const answer: ZoneVisitAnswer = {
      visits: [open, closed],
      total: 30,
      page: 1,
      pageSize: 25,
    };
    let respond: () => Promise<ZoneVisitAnswer> = pending;
    callMock.mockImplementation(() => respond());
    let widget: ReactTestRenderer | undefined;
    await act(async () => {
      widget = create(
        <ThemeProvider>
          <ZoneVisits zoneId="z1" />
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
    });
    // The typed field asks nothing until the pause; then one read for the settled needle.
    expect(callMock).toHaveBeenCalledTimes(2);
    await act(async () => {
      vi.advanceTimersByTime(LIMITS.searchPauseMs);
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
    // Page one's rows are not the pending page-two request's answer.
    const pageTwoPending = JSON.stringify(widget?.toJSON());
    expect(pageTwoPending).toContain('Asking the install for visits…');
    expect(pageTwoPending).not.toContain('Ada unit');
    await act(async () => {
      widget?.unmount();
    });
  });

  it('advances an open visit elapsed time on its bounded tick without another fetch', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const openShort: ZoneVisit = {
      ...open,
      enteredAt: new Date(NOW - 20_000).toISOString(),
    };
    callMock.mockResolvedValue({
      visits: [openShort, closed],
      total: 2,
      page: 1,
      pageSize: 25,
    });
    let widget: ReactTestRenderer;
    await act(async () => {
      widget = create(
        <ThemeProvider>
          <ZoneVisits zoneId="z1" />
        </ThemeProvider>,
      );
    });
    const elapsed = () => probe.rows.filter((row) => row.title === 'Ada unit').at(-1)?.value;
    expect(elapsed()).toBe('20 s so far');
    expect(callMock).toHaveBeenCalledTimes(1);
    await act(async () => {
      vi.advanceTimersByTime(5_000);
    });
    expect(elapsed()).toBe('25 s so far');
    expect(callMock).toHaveBeenCalledTimes(1);
    await act(async () => {
      widget.unmount();
    });
  });

  it('shortens leave time on the same reader-local day even across a UTC date boundary', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const sameLeft = '2026-12-25T00:30:00.000Z';
    const nextLeft = '2026-12-25T23:30:00.000Z';
    const sameReaderDay: ZoneVisit = {
      ...closed,
      unitId: 'u3',
      unitName: 'Cleo unit',
      enteredAt: '2026-12-24T23:30:00.000Z',
      leftAt: sameLeft,
      dwellS: 3600,
    };
    const nextReaderDay: ZoneVisit = {
      ...closed,
      unitId: 'u4',
      unitName: 'Dana unit',
      enteredAt: '2026-12-25T22:30:00.000Z',
      leftAt: nextLeft,
      dwellS: 3600,
    };
    callMock.mockResolvedValue({
      visits: [sameReaderDay, nextReaderDay],
      total: 2,
      page: 1,
      pageSize: 25,
    });
    let widget: ReactTestRenderer;
    await act(async () => {
      widget = create(
        <ThemeProvider>
          <ZoneVisits zoneId="z1" />
        </ThemeProvider>,
      );
    });
    const subtitle = (name: string) =>
      probe.rows.filter((row) => row.title === name).at(-1)?.subtitle;
    expect(subtitle('Cleo unit')).toBe(
      `${dateTime(sameReaderDay.enteredAt, 'Europe/Berlin')} – ${time(sameLeft, 'Europe/Berlin')}`,
    );
    expect(subtitle('Dana unit')).toBe(
      `${dateTime(nextReaderDay.enteredAt, 'Europe/Berlin')} – ${dateTime(nextLeft, 'Europe/Berlin')}`,
    );
    await act(async () => {
      widget.unmount();
    });
  });

  it('hides the previous visits while a new zone id is pending or missing', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const first: ZoneVisitAnswer = { visits: [open], total: 1, page: 1, pageSize: 25 };
    let respond: () => Promise<ZoneVisitAnswer> = () => Promise.resolve(first);
    callMock.mockImplementation(() => respond());
    let widget: ReactTestRenderer | undefined;
    await act(async () => {
      widget = create(
        <ThemeProvider>
          <ZoneVisits zoneId="z1" />
        </ThemeProvider>,
      );
    });
    expect(JSON.stringify(widget?.toJSON())).toContain('Ada unit');
    let rejectMissing: ((reason: ApiError) => void) | undefined;
    respond = () =>
      new Promise<ZoneVisitAnswer>((_resolve, reject) => {
        rejectMissing = reject;
      });
    await act(async () => {
      widget?.update(
        <ThemeProvider>
          <ZoneVisits zoneId="z2" />
        </ThemeProvider>,
      );
    });
    expect(callMock.mock.calls.at(-1)?.[3]).toMatchObject({ params: { id: 'z2' } });
    const pendingText = JSON.stringify(widget?.toJSON());
    expect(pendingText).toContain('Asking the install for visits…');
    expect(pendingText).not.toContain('Ada unit');
    await act(async () => {
      rejectMissing?.(new ApiError(404, 'not found'));
      await Promise.resolve();
      await Promise.resolve();
    });
    const missingText = JSON.stringify(widget?.toJSON());
    expect(missingText).toContain('This record is no longer available.');
    expect(missingText).not.toContain('Ada unit');
    await act(async () => {
      widget?.unmount();
    });
  });

  it('waits for the search pause and never asks the install for an intermediate needle', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    callMock.mockResolvedValue({ visits: [open], total: 2, page: 1, pageSize: 25 });
    let widget: ReactTestRenderer;
    await act(async () => {
      widget = create(
        <ThemeProvider>
          <ZoneVisits zoneId="z1" />
        </ThemeProvider>,
      );
    });
    expect(callMock).toHaveBeenCalledTimes(1);
    const field = () => probe.search.at(-1);
    await act(async () => {
      field()?.onChangeText('A');
    });
    expect(field()?.value).toBe('A');
    await act(async () => {
      vi.advanceTimersByTime(100);
    });
    await act(async () => {
      field()?.onChangeText('Ad');
    });
    await act(async () => {
      vi.advanceTimersByTime(100);
    });
    await act(async () => {
      field()?.onChangeText('Ada');
    });
    await act(async () => {
      vi.advanceTimersByTime(LIMITS.searchPauseMs - 1);
    });
    expect(callMock).toHaveBeenCalledTimes(1);
    await act(async () => {
      vi.advanceTimersByTime(1);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(callMock).toHaveBeenCalledTimes(2);
    expect(callMock.mock.calls.map((entry) => entry[3]?.query)).toEqual([
      { page: '1', pageSize: '25' },
      { page: '1', pageSize: '25', q: 'Ada' },
    ]);
    await act(async () => {
      widget.unmount();
    });
  });

  it('hides page one while page two or a changed filter is pending and keeps only a same-key answer', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const deferred = () => {
      let resolve: (answer: ZoneVisitAnswer) => void = () => {};
      let reject: (reason: Error) => void = () => {};
      const promise = new Promise<ZoneVisitAnswer>((res, rej) => {
        resolve = res;
        reject = rej;
      });
      return {
        promise,
        resolve: (answer: ZoneVisitAnswer) => resolve(answer),
        reject: (reason: Error) => reject(reason),
      };
    };
    const pageOne = deferred();
    let next = pageOne;
    callMock.mockImplementation(() => next.promise);
    let widget: ReactTestRenderer;
    await act(async () => {
      widget = create(
        <ThemeProvider>
          <ZoneVisits zoneId="z1" />
        </ThemeProvider>,
      );
    });
    await act(async () => {
      pageOne.resolve({ visits: [open], total: 30, page: 1, pageSize: 25 });
      await Promise.resolve();
      await Promise.resolve();
    });
    const rendered = () => JSON.stringify(widget.toJSON());
    expect(rendered()).toContain('Ada unit');

    const pageTwo = deferred();
    next = pageTwo;
    await act(async () => {
      probe.buttons.find((button) => button.label === 'Next page')?.onPress?.();
    });
    expect(callMock.mock.calls.at(-1)?.[3].query).toMatchObject({ page: '2' });
    expect(rendered()).toContain('Asking the install for visits…');
    expect(rendered()).not.toContain('Ada unit');
    await act(async () => {
      pageTwo.resolve({
        visits: [{ ...closed, unitId: 'u9', unitName: 'Page two unit' }],
        total: 30,
        page: 2,
        pageSize: 25,
      });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(rendered()).toContain('Page two unit');

    // A later poll failure over the same settled request may keep its own last-known rows.
    const failedPoll = deferred();
    next = failedPoll;
    await act(async () => {
      vi.advanceTimersByTime(LIMITS.pollMs);
    });
    await act(async () => {
      failedPoll.reject(new ApiError(0, 'offline'));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(rendered()).toContain('Page two unit');
    expect(rendered()).toContain('The install could not be reached. Try again.');

    // A changed filter is another request: its pending read must not show page two as current.
    const changed = deferred();
    next = changed;
    await act(async () => {
      const chip = probe.chips.find((entry) => entry.label === 'Day');
      chip?.onChoose(chip?.choices[0]?.value ?? null);
    });
    expect(callMock.mock.calls.at(-1)?.[3].query).toMatchObject({ page: '1' });
    expect(rendered()).toContain('Asking the install for visits…');
    expect(rendered()).not.toContain('Page two unit');
    expect(rendered()).not.toContain('The install could not be reached. Try again.');
    await act(async () => {
      changed.resolve({ visits: [], total: 0, page: 1, pageSize: 25 });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(rendered()).toContain('No visits match this filter.');
    await act(async () => {
      widget.unmount();
    });
  });
});
