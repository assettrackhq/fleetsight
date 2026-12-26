// Real unit settings composition with lightweight native controls; no runtime or network is
// simulated here. The screen's reads run through the real hooks against a scripted fetch.
import type { ComponentProps, ReactNode } from 'react';
import { useEffect } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fixtureUnit } from '@/api/navigation.fixture';
import type { DeviceLogPage, Unit, VehicleRow } from '@/api/schema';
import Settings from '../../app/(app)/(fleet)/unit/[id]/settings';

const MOMENT = '2026-12-25T05:00:00.000Z';
const probe = vi.hoisted(() => ({
  rows: [] as Array<ComponentProps<typeof import('@/ui')['ListRow']>>,
  fields: [] as Array<ComponentProps<typeof import('@/ui')['RowField']>>,
  buttons: [] as Array<ComponentProps<typeof import('@/ui')['Button']>>,
  refusals: [] as ReactNode[],
  headerRight: undefined as (() => ReactNode) | undefined,
  canWrite: true,
  permissionFailure: false,
  appStates: new Set<(state: string) => void>(),
  lost: vi.fn(),
  error: null as string | null,
  send: vi.fn(),
  ask: vi.fn(),
  done: vi.fn(),
  refused: vi.fn(),
  prevent: [] as boolean[],
  preventCallback: undefined as ((options: { repeat: () => void }) => void) | undefined,
  repeat: vi.fn(),
  unit: null as Unit | null,
  log: { entries: [], total: 0, page: 1, pageSize: 20 } as DeviceLogPage,
  logFailure: false,
  deferLog: null as Promise<Response> | null,
}));
type Children = { children?: ReactNode };

vi.mock('@/api/hooks', async (original) => {
  const actual = await original<typeof import('@/api/hooks')>();
  return {
    ...actual,
    useSend: () => ({ send: probe.send, busy: false, error: probe.error }),
  };
});
vi.mock('@/api/session', () => ({
  useSession: () => ({ base: 'https://fleet.test', lost: probe.lost }),
}));
vi.mock('expo-router', () => ({
  useFocusEffect: (effect: () => undefined | (() => void)) => useEffect(effect, [effect]),
  Stack: {
    Screen: ({ options }: { options: { headerRight?: () => ReactNode } }) => {
      probe.headerRight = options.headerRight;
      return null;
    },
  },
  useLocalSearchParams: () => ({ id: 'fixture-1' }),
  usePreventRemove: (blocked: boolean, callback?: (options: { repeat: () => void }) => void) => {
    probe.prevent.push(blocked);
    probe.preventCallback = callback;
  },
}));
vi.mock('@/lib/feel', () => ({
  feel: { done: probe.done, refused: probe.refused, select: vi.fn(), tap: vi.fn() },
}));
vi.mock('@/lib/format', () => ({
  dateTime: (iso: string) => `dt ${iso}`,
  bytes: (value: number) => `${value} bytes`,
  since: (iso: string) => `since ${iso}`,
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ c: { success: 'green' } }) }));
vi.mock('react-native', () => ({
  AppState: {
    currentState: 'active',
    addEventListener: (_event: string, change: (state: string) => void) => {
      probe.appStates.add(change);
      return { remove: () => probe.appStates.delete(change) };
    },
  },
  Switch: () => null,
  Platform: { OS: 'ios' },
}));
vi.mock('@/ui', () => ({
  ask: probe.ask,
  Page: ({ children }: Children) => <main>{children}</main>,
  Group: ({ title, note, children }: Children & { title?: string; note?: string }) => (
    <section>
      {title}
      {children}
      {note}
    </section>
  ),
  Inset: ({ children }: Children) => <div>{children}</div>,
  ListRow: (props: ComponentProps<typeof import('@/ui')['ListRow']>) => {
    probe.rows.push(props);
    return (
      <div>
        <span>{props.title}</span>
        <span>{props.value}</span>
        <span>{props.subtitle}</span>
      </div>
    );
  },
  RowField: (props: ComponentProps<typeof import('@/ui')['RowField']>) => {
    probe.fields.push(props);
    return (
      <div>
        <input aria-label={props.accessibilityLabel ?? props.label} value={props.value} readOnly />
        {props.trailing}
      </div>
    );
  },
  Button: (props: ComponentProps<typeof import('@/ui')['Button']>) => {
    probe.buttons.push(props);
    return <button type="button">{props.label}</button>;
  },
  Refusal: ({ children }: Children) => {
    probe.refusals.push(children);
    return <aside>{children}</aside>;
  },
  Txt: ({ children }: Children) => <span>{children}</span>,
  Busy: ({ label }: { label: string }) => <span>{label}</span>,
  Missing: ({ children }: Children) => <div>{children}</div>,
}));

const makeUnit = (): Unit => ({
  ...fixtureUnit(1),
  channels: [
    { name: 'Road', on: true },
    { name: 'Cargo', on: true },
  ],
  cameraChannels: 2,
  trip: {
    settings: {
      detection: 'speed',
      movingKmh: 5,
      stillSeconds: 60,
      minMovingSeconds: 60,
      shortestSeconds: 300,
      leastKm: 0.1,
      idleShortestSeconds: 300,
      gapMinutes: 30,
    },
    own: ['movingKmh'],
    ignitionSensor: true,
  },
});
let unit = makeUnit();
const rowOf = (value: Unit): VehicleRow => ({ ...value });
const fetched = vi.fn<typeof fetch>();

const field = (label: string) => probe.fields.findLast((item) => item.label === label);
const row = (title: string) => probe.rows.findLast((item) => item.title === title);
const button = (label: string) => probe.buttons.findLast((item) => item.label === label);

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function mount() {
  let widget!: ReactTestRenderer;
  await act(async () => {
    widget = create(<Settings />);
  });
  await settle();
  await settle();
  return widget;
}

function renderHeaderSave() {
  if (probe.headerRight) renderToStaticMarkup(probe.headerRight());
}

async function clickSave() {
  renderHeaderSave();
  await act(async () => {
    await button('Save')?.onPress?.();
  });
  await settle();
}

const trimUnit = (overrides: Partial<Unit>): Unit => ({ ...makeUnit(), ...overrides });

beforeEach(() => {
  unit = makeUnit();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  probe.rows.length = 0;
  probe.fields.length = 0;
  probe.buttons.length = 0;
  probe.refusals.length = 0;
  probe.headerRight = undefined;
  probe.canWrite = true;
  probe.permissionFailure = false;
  probe.appStates.clear();
  probe.prevent.length = 0;
  probe.preventCallback = undefined;
  probe.unit = unit;
  probe.log = { entries: [], total: 0, page: 1, pageSize: 20 };
  probe.logFailure = false;
  probe.deferLog = null;
  vi.stubGlobal('fetch', fetched);
  fetched.mockImplementation(async (url) => {
    const path = new URL(String(url)).pathname;
    if (path === '/v1/users/allowed') {
      const allowed = probe.canWrite ? ['settings.write'] : [];
      return probe.permissionFailure
        ? Response.json({ error: 'Offline' }, { status: 403 })
        : Response.json({ role: 'viewer', actions: allowed, allowed });
    }
    if (path === `/v1/vehicles/${unit.id}`) return Response.json(probe.unit);
    if (path === `/v1/vehicles/${unit.id}/log`) {
      if (probe.deferLog) return probe.deferLog;
      return probe.logFailure
        ? Response.json({ error: 'device log refused' }, { status: 403 })
        : Response.json(probe.log);
    }
    throw new Error(`Unexpected test request: ${String(url)}`);
  });
  probe.error = null;
  vi.clearAllMocks();
});

describe('exact settings patch', () => {
  it('disables Save when clean and sends only changed fields and trip keys', async () => {
    probe.send.mockResolvedValue(rowOf(unit));
    probe.ask.mockImplementation((title: string, picks: Array<{ label: string }>, then) => {
      if (title === 'Icon') then(picks.findIndex((pick) => pick.label === 'Truck'));
      if (title === 'Colour') then(picks.findIndex((pick) => pick.label === 'Red'));
    });
    const widget = await mount();
    renderHeaderSave();
    expect(button('Save')?.disabled).toBe(true);
    expect(probe.send).not.toHaveBeenCalled();

    await act(async () => {
      field('Name')?.onChangeText?.('New name');
      field('Plate')?.onChangeText?.('NEW-1');
      field('Model')?.onChangeText?.('Cargo');
      field('VIN')?.onChangeText?.('NEWVIN');
      row('Icon')?.onPress?.();
      row('Colour')?.onPress?.();
      row('Teltonika')?.onPress?.();
      field('Moving speed (km/h)')?.onChangeText?.('7');
      field('Gap minutes')?.onChangeText?.('');
    });
    renderHeaderSave();
    expect(button('Save')?.disabled).toBe(false);
    await clickSave();

    expect(probe.send).toHaveBeenCalledExactlyOnceWith({
      params: { id: unit.id },
      body: {
        name: 'New name',
        plate: 'NEW-1',
        vin: 'NEWVIN',
        model: 'Cargo',
        icon: 'truck',
        color: 'red',
        protocol: 'teltonika',
        trip: { movingKmh: 7, gapMinutes: null },
      },
    });
    expect(probe.done).toHaveBeenCalledOnce();
    await act(async () => widget.unmount());
  });

  it('sends nothing when there is no change', async () => {
    const widget = await mount();
    await clickSave();
    expect(probe.send).not.toHaveBeenCalled();
    expect(probe.prevent.at(-1)).toBe(false);
    await act(async () => widget.unmount());
  });

  it('recovers a cleared trip field to the server value after the accepted save', async () => {
    unit = trimUnit({
      trip: {
        settings: { ...makeUnit().trip.settings, movingKmh: 9 },
        own: ['movingKmh'],
        ignitionSensor: true,
      },
    });
    probe.unit = unit;
    probe.send.mockImplementation(async () => {
      probe.unit = trimUnit({
        trip: {
          settings: { ...makeUnit().trip.settings, movingKmh: 5 },
          own: [],
          ignitionSensor: true,
        },
      });
      return rowOf(probe.unit);
    });
    const widget = await mount();
    expect(field('Moving speed (km/h)')?.value).toBe('9');
    await act(async () => {
      field('Moving speed (km/h)')?.onChangeText?.('');
    });
    await clickSave();
    expect(probe.send).toHaveBeenCalledExactlyOnceWith({
      params: { id: unit.id },
      body: { trip: { movingKmh: null } },
    });
    expect(field('Moving speed (km/h)')?.value).toBe('5');
    expect(JSON.stringify(widget.toJSON())).toContain('Install default');
    expect(probe.done).toHaveBeenCalledOnce();
    await act(async () => widget.unmount());
  });
});

describe('device ID confirmation and refusals', () => {
  it('asks before changing the device ID and keeps drafts when cancelled', async () => {
    probe.send.mockResolvedValue(rowOf(unit));
    const widget = await mount();
    await act(async () => {
      field('Device ID')?.onChangeText?.('new-ident');
    });
    await clickSave();
    expect(probe.send).not.toHaveBeenCalled();
    const confirmation = probe.ask.mock.calls.find(([title]) => title === 'Change the device ID?');
    expect(confirmation).toBeDefined();
    expect(confirmation?.[3]).toMatch(/History stays with this unit/);
    const decide = confirmation?.[2] as (at: number | null) => void;
    await act(async () => decide(null));
    expect(probe.send).not.toHaveBeenCalled();
    expect(field('Device ID')?.value).toBe('new-ident');

    await clickSave();
    const next = probe.ask.mock.calls.findLast(([title]) => title === 'Change the device ID?');
    const accept = next?.[2] as (at: number | null) => void;
    await act(async () => accept(0));
    await settle();
    expect(probe.send).toHaveBeenCalledExactlyOnceWith({
      params: { id: unit.id },
      body: { ident: 'new-ident' },
    });
    await act(async () => widget.unmount());
  });

  it.each([
    ['duplicate', 'That device ID is already used.'],
    ['format', 'The device ID must be 8 to 16 characters.'],
    ['units_locked', 'The install has locked its units, so they cannot be changed.'],
    ['offline', 'Cannot reach https://fleet.test. The install did not answer.'],
  ])(
    'shows the %s server reason and preserves every draft and the dirty guard',
    async (_, error) => {
      probe.error = error;
      probe.send.mockResolvedValue(null);
      const widget = await mount();
      await act(async () => {
        field('Name')?.onChangeText?.('Draft name');
        field('Plate')?.onChangeText?.('DRAFT-1');
        field('Gap minutes')?.onChangeText?.('45');
      });
      await clickSave();
      expect(probe.send).toHaveBeenCalledExactlyOnceWith({
        params: { id: unit.id },
        body: { name: 'Draft name', plate: 'DRAFT-1', trip: { gapMinutes: 45 } },
      });
      expect(probe.refused).toHaveBeenCalledOnce();
      expect(JSON.stringify(widget.toJSON())).toContain(error);
      expect(field('Name')?.value).toBe('Draft name');
      expect(field('Plate')?.value).toBe('DRAFT-1');
      expect(field('Gap minutes')?.value).toBe('45');
      expect(probe.prevent.at(-1)).toBe(true);
      await act(async () => widget.unmount());
    },
  );
});

describe('dirty leave guard', () => {
  it('blocks leaving while dirty, asks to discard, and lets the navigation through once', async () => {
    probe.send.mockResolvedValue(rowOf(unit));
    const widget = await mount();
    expect(probe.prevent.at(-1)).toBe(false);
    await act(async () => {
      field('Name')?.onChangeText?.('Dirty name');
    });
    expect(probe.prevent.at(-1)).toBe(true);
    await act(async () => {
      probe.preventCallback?.({ repeat: probe.repeat });
    });
    expect(probe.repeat).not.toHaveBeenCalled();
    const discard = probe.ask.mock.calls.findLast(
      ([title]) => title === 'Discard unsaved changes?',
    );
    expect(discard).toBeDefined();
    const decide = discard?.[2] as (at: number | null) => void;
    await act(async () => decide(0));
    await act(async () => widget.unmount());
    expect(probe.repeat).toHaveBeenCalledOnce();
  });
});

describe('read-only access and connection', () => {
  it('keeps every setting, connection and log row readable without any edit or Save control', async () => {
    probe.canWrite = false;
    probe.log = {
      entries: [
        {
          at: MOMENT,
          event: 'session.opened',
          reason: null,
          detail: null,
          command: null,
          rttMs: null,
        },
      ],
      total: 1,
      page: 1,
      pageSize: 20,
    };
    const widget = await mount();
    expect(probe.headerRight).toBeUndefined();
    expect(probe.buttons).toEqual([]);
    expect(probe.fields).toEqual([]);
    expect(row('Name')?.value).toBe(unit.name);
    expect(row('Protocol')?.value).toBe('JT/T 808');
    expect(row('Moving speed (km/h)')?.value).toBe('5');
    expect(row('Moving speed (km/h)')?.subtitle).toBe('Unit setting');
    expect(row('Gap minutes')?.subtitle).toBe('Install default');
    expect(row('Connection')?.onPress).toBeUndefined();
    expect(row('Name')?.onPress).toBeUndefined();
    expect(JSON.stringify(widget.toJSON())).toContain('Session opened');
    await act(async () => widget.unmount());
  });

  it('shows unavailable rather than healthy for a camera that never connected', async () => {
    unit = trimUnit({
      connected: false,
      lastActiveAt: null,
      protocol: null,
      expectedProtocol: null,
      cameraChannels: null,
      cameraSd: 'unknown',
      cameraObstructed: false,
      cameraHealthAt: null,
    });
    probe.unit = unit;
    const widget = await mount();
    expect(row('Connection')?.value).toBe('Unavailable');
    expect(row('Connection')?.subtitle).toBe('The camera has never connected.');
    expect(row('Last active')?.value).toBe('Unavailable');
    expect(row('Actual protocol')?.value).toBe('Unavailable');
    expect(row('Expected protocol')?.value).toBe('Unavailable');
    expect(row('SD card')?.value).toBe('Unavailable');
    expect(row('Lens')?.value).toBe('Unavailable');
    expect(row('Data this month')?.value).toBe('1024 bytes');
    expect(row('Data total')?.value).toBe('2048 bytes');
    await act(async () => widget.unmount());
  });

  it('shows not connected once the camera has been active before', async () => {
    unit = trimUnit({ connected: false });
    probe.unit = unit;
    const widget = await mount();
    expect(row('Connection')?.value).toBe('Not connected');
    expect(row('Connection')?.subtitle).toBe('The camera is not connected.');
    await act(async () => widget.unmount());
  });

  it('shows connected and clear only when the server actually says so', async () => {
    const widget = await mount();
    expect(row('Connection')?.value).toBe('Connected');
    expect(row('Lens')?.value).toBe('Clear');
    expect(row('SD card')?.value).toBe('Unavailable');
    await act(async () => widget.unmount());
  });

  it('renders log timestamps, events, reason, detail, command and RTT when present', async () => {
    probe.log = {
      entries: [
        {
          at: MOMENT,
          event: 'session.opened',
          reason: null,
          detail: null,
          command: null,
          rttMs: null,
        },
        {
          at: '2026-12-25T05:01:00.000Z',
          event: 'command.failed',
          reason: 'refused',
          detail: 'camera busy',
          command: 'reboot',
          rttMs: 1234,
        },
      ],
      total: 2,
      page: 1,
      pageSize: 20,
    };
    const widget = await mount();
    const opened = row('Session opened');
    expect(opened?.subtitle).toBe(`dt ${MOMENT}`);
    const failed = row('Command failed');
    expect(failed?.subtitle).toContain('dt 2026-12-25T05:01:00.000Z');
    expect(failed?.subtitle).toContain('Reason: Refused');
    expect(failed?.subtitle).toContain('Detail: camera busy');
    expect(failed?.subtitle).toContain('Command: reboot');
    expect(failed?.subtitle).toContain('RTT: 1234 ms');
    await act(async () => widget.unmount());
  });

  it('handles an empty and a failed device log without pretending it is healthy', async () => {
    let widget = await mount();
    expect(row('No device log entries')).toBeDefined();
    await act(async () => widget.unmount());

    probe.logFailure = true;
    probe.rows.length = 0;
    widget = await mount();
    expect(row('Device log unavailable')?.value).toBe('Unavailable');
    expect(row('Device log unavailable')?.subtitle).toContain('Device log refused');
    await act(async () => widget.unmount());
  });

  it('shows the device log loading while its read is in flight', async () => {
    let release!: (answer: Response) => void;
    probe.log = { entries: [], total: 0, page: 1, pageSize: 20 };
    probe.deferLog = new Promise<Response>((resolve) => {
      release = resolve;
    });
    let widget!: ReactTestRenderer;
    await act(async () => {
      widget = create(<Settings />);
    });
    await settle();
    expect(probe.rows.some((item) => item.title === 'Loading the device log…')).toBe(true);
    await act(async () => {
      release(Response.json(probe.log));
    });
    await settle();
    expect(row('No device log entries')).toBeDefined();
    await act(async () => widget.unmount());
  });
});
