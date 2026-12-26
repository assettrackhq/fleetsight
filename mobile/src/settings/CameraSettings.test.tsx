// Real Settings composition with lightweight native controls; no runtime or network is simulated here.
import type { ComponentProps, ReactNode } from 'react';
import { useEffect } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ACCESS_ERROR } from '@/api/access';
import { fixtureUnit } from '@/api/navigation.fixture';
import type { Unit } from '@/api/schema';
import Settings from '../../app/(app)/(fleet)/unit/[id]/settings';
import { CameraCountPicker } from './CameraCountPicker';
import { CameraSettings } from './CameraSettings';

const MOMENT = '2026-12-25T05:00:00.000Z';
const probe = vi.hoisted(() => ({
  rows: [] as Array<ComponentProps<typeof import('@/ui')['ListRow']>>,
  fields: [] as Array<ComponentProps<typeof import('@/ui')['RowField']>>,
  buttons: [] as Array<ComponentProps<typeof import('@/ui')['Button']>>,
  headerRight: undefined as (() => ReactNode) | undefined,
  canWrite: true,
  permissionFailure: false,
  appStates: new Set<(state: string) => void>(),
  lost: vi.fn(),
  switches: [] as Array<{ value: boolean; onValueChange?: (on: boolean) => void }>,
  platform: 'ios' as string,
  error: null as string | null,
  send: vi.fn(),
  ask: vi.fn(),
  select: vi.fn(),
  cancel: vi.fn(),
  back: vi.fn(),
  done: vi.fn(),
  refused: vi.fn(),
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
  usePreventRemove: () => undefined,
}));
vi.mock('@/navigation/back', () => ({ useBack: () => probe.back }));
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
  Switch: (props: { value: boolean; onValueChange?: (on: boolean) => void }) => {
    probe.switches.push(props);
    return null;
  },
  Platform: {
    get OS() {
      return probe.platform;
    },
  },
}));
vi.mock('@/ui', () => ({
  CameraHealth: () => null,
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
        {props.title}
        {props.value}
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
  Refusal: ({ children }: Children) => <aside>{children}</aside>,
  Txt: ({ children }: Children) => <span>{children}</span>,
  Busy: ({ label }: { label: string }) => <span>{label}</span>,
  Missing: ({ children }: Children) => <div>{children}</div>,
}));

const makeUnit = (): Unit => ({
  ...fixtureUnit(1),
  channels: [
    { name: 'Road', on: true },
    { name: 'Cargo', on: true },
    { name: 'Cabin', on: true },
  ],
  cameraChannels: 3,
  cameraHealth: {
    status: 'attention',
    reasons: [
      { code: 'offline', since: MOMENT, channel: null },
      { code: 'channel_lost', since: MOMENT, channel: 2 },
      { code: 'storage', since: MOMENT, channel: null },
      { code: 'lens_covered', since: MOMENT, channel: null },
    ],
  },
});
let unit = makeUnit();
const fetched = vi.fn<typeof fetch>();
const accessReads = () =>
  fetched.mock.calls.filter(([url]) => String(url).endsWith('/v1/users/allowed')).length;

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
  return widget;
}

async function unavailable() {
  const previous = accessReads();
  probe.permissionFailure = true;
  expect(probe.appStates.size).toBeGreaterThan(0);
  await act(async () => {
    for (const change of probe.appStates) change('background');
  });
  await settle();
  await act(async () => {
    for (const change of probe.appStates) change('active');
  });
  await settle();
  expect(accessReads()).toBe(previous + 1);
  expect(
    fetched.mock.calls.some(([url]) => String(url) === 'https://fleet.test/v1/users/allowed'),
  ).toBe(true);
}

async function recover() {
  const previous = accessReads();
  probe.permissionFailure = false;
  await act(async () => {
    probe.buttons.findLast((button) => button.label === 'Try again')?.onPress?.();
  });
  await settle();
  expect(accessReads()).toBe(previous + 1);
}

beforeEach(() => {
  unit = makeUnit();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  probe.rows.length = 0;
  probe.fields.length = 0;
  probe.buttons.length = 0;
  probe.headerRight = undefined;
  probe.canWrite = true;
  probe.permissionFailure = false;
  probe.appStates.clear();
  probe.switches.length = 0;
  vi.stubGlobal('fetch', fetched);
  fetched.mockImplementation(async (url) => {
    if (String(url).endsWith('/v1/users/allowed')) {
      const allowed = probe.canWrite ? ['settings.write'] : [];
      return probe.permissionFailure
        ? Response.json({ error: 'Offline' }, { status: 403 })
        : Response.json({ role: 'viewer', actions: allowed, allowed });
    }
    if (String(url).endsWith(`/v1/vehicles/${unit.id}`)) return Response.json(unit);
    if (String(url).endsWith(`/v1/vehicles/${unit.id}/log`)) {
      return Response.json({ entries: [], total: 0, page: 1, pageSize: 20 });
    }
    throw new Error(`Unexpected test request: ${String(url)}`);
  });
  probe.platform = 'ios';
  probe.error = null;
  vi.clearAllMocks();
});

describe('camera-only patch and returned answer', () => {
  it('takes count and exact ordered channels from the server answer', () => {
    const answer = {
      ...unit,
      cameraChannels: 2,
      channels: [{ name: 'Server road', on: false }, ...unit.channels.slice(1)],
    };
    const markup = renderToStaticMarkup(<CameraSettings unit={answer} canWrite={false} />);
    expect(markup).toContain('Server road');
    expect(probe.rows.find((row) => row.title === 'Camera count')?.value).toBe('2');
  });

  it('uses the native action sheet for no camera and each whole count on iOS', () => {
    renderToStaticMarkup(<CameraSettings unit={unit} canWrite />);
    probe.rows.find((row) => row.title === 'Camera count')?.onPress?.();
    expect(probe.ask).toHaveBeenCalledOnce();
    expect(probe.ask.mock.calls[0]?.[0]).toBe('Camera channels');
    expect(probe.ask.mock.calls[0]?.[1].map((pick: { label: string }) => pick.label)).toEqual([
      'No camera',
      ...Array.from({ length: 16 }, (_, at) => String(at + 1)),
    ]);
  });

  it('uses the in-app picker rather than a three-button alert on Android', () => {
    probe.platform = 'android';
    renderToStaticMarkup(<CameraSettings unit={unit} canWrite />);
    probe.rows.find((row) => row.title === 'Camera count')?.onPress?.();
    expect(probe.ask).not.toHaveBeenCalled();
  });

  it('offers every count and cancellation in the non-iOS picker', () => {
    const markup = renderToStaticMarkup(
      <CameraCountPicker selected={3} onSelect={probe.select} onCancel={probe.cancel} />,
    );
    expect(markup).toContain('Choose from 1 to 16 channels, or no camera.');
    const choices = probe.rows.filter((row) => row.title !== 'Cancel');
    expect(choices.map((row) => row.title)).toEqual([
      'No camera',
      ...Array.from({ length: 16 }, (_, at) => String(at + 1)),
    ]);
    expect(choices.find((row) => row.title === '3')?.value).toBe('Current');
    for (const [at, choice] of choices.entries()) {
      choice.onPress?.();
      expect(probe.select).toHaveBeenNthCalledWith(at + 1, at === 0 ? null : at);
    }
    probe.rows.find((row) => row.title === 'Cancel')?.onPress?.();
    expect(probe.cancel).toHaveBeenCalledOnce();
    expect(markup).toContain('Cancel');
  });
});

describe('camera read and refusal states', () => {
  it('keeps camera, count, all health reasons and privacy text readable without a Save', () => {
    const markup = renderToStaticMarkup(<CameraSettings unit={unit} canWrite={false} />);
    expect(markup).toContain('Camera count');
    expect(markup).toContain('Road');
    expect(markup).toContain('Needs attention');
    expect(markup).toContain('Offline · not reporting');
    expect(markup).toContain('No video on Cargo');
    expect(markup).toContain('Card missing or failing');
    expect(markup).toContain('Lens covered');
    expect(markup).toContain(`since ${MOMENT}`);
    expect(markup).toContain('neither watched live nor pulled from the card');
    expect(markup).not.toContain('Save camera');
    expect(probe.rows.find((row) => row.title === 'Camera count')?.onPress).toBeUndefined();
    expect(probe.fields).toEqual([]);
  });

  it.each([
    ['400', 'channels must be a whole number from 1 to 16'],
    ['403', 'Your role does not allow settings.write.'],
    ['offline', 'The install could not be reached. Nothing was sent.'],
  ])(
    'shows the exact %s refusal beside the count and retains the Save and channel controls',
    async (_, error) => {
      probe.error = error;
      probe.send.mockResolvedValue(null);
      const show = () => renderToStaticMarkup(<CameraSettings unit={unit} canWrite />);
      expect(show()).toContain(error);
      await probe.buttons.find((button) => button.label === 'Save camera')?.onPress();
      expect(probe.send).toHaveBeenCalledOnce();
      await vi.waitFor(() => expect(probe.refused).toHaveBeenCalledOnce());
      const after = show();
      expect(after).toContain(error);
      expect(probe.fields.slice(-3).map((field) => field.value)).toEqual([
        'Road',
        'Cargo',
        'Cabin',
      ]);
    },
  );
  it('guards a deferred iOS camera choice and detached channel callbacks', async () => {
    let widget!: ReactTestRenderer;
    await act(async () => {
      widget = create(<CameraSettings unit={unit} canWrite />);
    });
    await act(async () => {
      probe.rows.findLast((row) => row.title === 'Camera count')?.onPress?.();
    });
    const deferred = probe.ask.mock.calls.at(-1)?.[2] as (at: number | null) => void;
    await act(async () => deferred(2));
    expect(probe.rows.findLast((row) => row.title === 'Camera count')?.value).toBe('2');
    const detachedName = probe.fields.findLast(
      (field) => field.accessibilityLabel === 'Name of channel 1',
    );
    const detachedSwitch = probe.switches.at(-2);
    const detachedChoice = probe.rows.findLast((row) => row.title === 'Camera count');
    const detachedSave = probe.buttons.findLast((button) => button.label === 'Save camera');
    const previousChoices = probe.ask.mock.calls.length;
    await act(async () =>
      widget.update(<CameraSettings unit={unit} canWrite={false} draftMounted />),
    );
    await act(async () => {
      detachedName?.onChangeText('Replacement channel');
      detachedSwitch?.onValueChange?.(false);
      detachedChoice?.onPress?.();
      detachedSave?.onPress?.();
      deferred(1);
    });
    expect(probe.fields.slice(-3).map((field) => field.value)).toEqual(['Road', 'Cargo', 'Cabin']);
    expect(probe.switches.at(-2)?.value).toBe(true);
    expect(probe.rows.findLast((row) => row.title === 'Camera count')?.value).toBe('2');
    expect(probe.ask).toHaveBeenCalledTimes(previousChoices);
    expect(probe.send).not.toHaveBeenCalled();
    await act(async () => widget.unmount());
  });
});

describe('unit Settings ownership and permission entry', () => {
  it('keeps name, plate and VIN out of the camera write and sends only changed unit fields', async () => {
    probe.send.mockResolvedValue(unit);
    const widget = await mount();
    expect(probe.headerRight).toBeDefined();
    await act(async () => {
      probe.fields.findLast((field) => field.label === 'Name')?.onChangeText?.('Draft name');
    });
    if (probe.headerRight) renderToStaticMarkup(probe.headerRight());
    await act(async () => {
      await probe.buttons.findLast((button) => button.label === 'Save')?.onPress?.();
    });
    expect(probe.send).toHaveBeenCalledWith({
      params: { id: unit.id },
      body: { name: 'Draft name' },
    });
    expect(probe.back).not.toHaveBeenCalled();
    await act(async () => widget.unmount());
  });

  it('retains detached drafts through real access retry, then saves both forms', async () => {
    probe.send.mockResolvedValue(unit);
    const widget = await mount();
    await act(async () => {
      probe.fields.findLast((field) => field.label === 'Name')?.onChangeText?.('Draft unit');
      probe.fields
        .findLast((field) => field.accessibilityLabel === 'Name of channel 1')
        ?.onChangeText?.('Draft channel');
    });
    if (probe.headerRight) renderToStaticMarkup(probe.headerRight());
    const detachedProfileSave = probe.buttons.findLast((button) => button.label === 'Save');
    const detachedCameraSave = probe.buttons.findLast((button) => button.label === 'Save camera');
    const detachedName = probe.fields.findLast((field) => field.label === 'Name');
    const detachedChannel = probe.fields.findLast(
      (field) => field.accessibilityLabel === 'Name of channel 1',
    );
    const detachedSwitch = probe.switches.at(-3);
    await unavailable();
    expect(probe.fields.findLast((field) => field.label === 'Name')?.value).toBe('Draft unit');
    expect(
      probe.fields.findLast((field) => field.accessibilityLabel === 'Name of channel 1')?.value,
    ).toBe('Draft channel');
    expect(probe.headerRight).toBeUndefined();
    await act(async () => {
      detachedName?.onChangeText?.('Replacement unit');
      detachedChannel?.onChangeText?.('Replacement channel');
      detachedSwitch?.onValueChange?.(false);
      detachedProfileSave?.onPress?.();
      detachedCameraSave?.onPress?.();
      probe.fields.findLast((field) => field.label === 'Plate')?.onChangeText?.('Plate draft');
      probe.fields.findLast((field) => field.label === 'VIN')?.onChangeText?.('VIN draft');
      probe.fields
        .findLast((field) => field.accessibilityLabel === 'Name of channel 1')
        ?.onChangeText?.('Current replacement');
    });
    expect(probe.fields.findLast((field) => field.label === 'Name')?.value).toBe('Draft unit');
    expect(probe.fields.findLast((field) => field.label === 'Plate')?.value).toBe(unit.plate);
    expect(probe.fields.findLast((field) => field.label === 'VIN')?.value).toBe(unit.vin);
    expect(
      probe.fields.findLast((field) => field.accessibilityLabel === 'Name of channel 1')?.value,
    ).toBe('Draft channel');
    expect(probe.switches.at(-3)?.value).toBe(true);
    expect(probe.send).not.toHaveBeenCalled();
    expect(JSON.stringify(widget.toJSON())).toContain(ACCESS_ERROR);
    await recover();
    expect(probe.fields.findLast((field) => field.label === 'Name')?.value).toBe('Draft unit');
    expect(
      probe.fields.findLast((field) => field.accessibilityLabel === 'Name of channel 1')?.value,
    ).toBe('Draft channel');
    expect(probe.headerRight).toBeDefined();
    if (probe.headerRight) renderToStaticMarkup(probe.headerRight());
    await act(async () => {
      await probe.buttons.findLast((button) => button.label === 'Save')?.onPress?.();
    });
    expect(probe.send).toHaveBeenNthCalledWith(1, {
      params: { id: unit.id },
      body: { name: 'Draft unit' },
    });
    await act(async () => {
      await probe.buttons.findLast((button) => button.label === 'Save camera')?.onPress?.();
    });
    expect(probe.send).toHaveBeenNthCalledWith(2, {
      params: { id: unit.id },
      body: {
        cameraChannels: 3,
        channels: [{ name: 'Draft channel', on: true }, ...unit.channels.slice(1)],
      },
    });
    expect(probe.done).toHaveBeenCalledTimes(2);
    expect(probe.back).not.toHaveBeenCalled();
    await act(async () => widget.unmount());
    probe.permissionFailure = true;
    probe.fields.length = 0;
    probe.rows.length = 0;
    probe.buttons.length = 0;
    probe.headerRight = undefined;
    const initial = await mount();
    expect(probe.fields).toEqual([]);
    expect(JSON.stringify(initial.toJSON())).toContain(ACCESS_ERROR);
    await act(async () => initial.unmount());
  });

  it('opens a reader to readable unit and camera information with neither Save', async () => {
    probe.canWrite = false;
    const widget = await mount();
    const markup = JSON.stringify(widget.toJSON());
    expect(markup).toContain(unit.name);
    expect(markup).toContain('Camera count');
    expect(markup).toContain('Needs attention');
    expect(markup).not.toContain('Save');
    expect(probe.headerRight).toBeUndefined();
    expect(probe.buttons).toEqual([]);
  });
});
