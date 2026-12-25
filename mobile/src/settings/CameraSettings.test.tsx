// Real Settings composition with lightweight native controls; no runtime or network is simulated here.
import type { ComponentProps, ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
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
  permissionError: null as string | null,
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

vi.mock('@/api/hooks', () => ({
  useLoad: () => ({ data: unit, error: null, loading: false }),
  useSend: () => ({ send: probe.send, busy: false, error: probe.error }),
}));
vi.mock('@/api/access', async (original) => ({
  ...(await original<typeof import('@/api/access')>()),
  useAccess: () => {
    const allowed = probe.canWrite ? ['settings.write'] : [];
    return {
      loading: false,
      error: probe.permissionError,
      answer: probe.permissionError ? null : { role: 'viewer', allowed },
      can: (action: string) => !probe.permissionError && allowed.includes(action),
    };
  },
}));
vi.mock('expo-router', () => ({
  Stack: {
    Screen: ({ options }: { options: { headerRight?: () => ReactNode } }) => {
      probe.headerRight = options.headerRight;
      return null;
    },
  },
  useLocalSearchParams: () => ({ id: 'fixture-1' }),
}));
vi.mock('@/navigation/back', () => ({ useBack: () => probe.back }));
vi.mock('@/lib/feel', () => ({
  feel: { done: probe.done, refused: probe.refused, select: vi.fn(), tap: vi.fn() },
}));
vi.mock('@/lib/format', () => ({ since: (iso: string) => `since ${iso}` }));
vi.mock('@/theme', () => ({ useTheme: () => ({ c: { success: 'green' } }) }));
vi.mock('react-native', () => ({
  Switch: () => null,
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
      <input aria-label={props.accessibilityLabel ?? props.label} value={props.value} readOnly />
    );
  },
  Button: (props: ComponentProps<typeof import('@/ui')['Button']>) => {
    probe.buttons.push(props);
    return <button type="button">{props.label}</button>;
  },
  Refusal: ({ children }: Children) => <aside>{children}</aside>,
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

beforeEach(() => {
  unit = makeUnit();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  probe.rows.length = 0;
  probe.fields.length = 0;
  probe.buttons.length = 0;
  probe.headerRight = undefined;
  probe.canWrite = true;
  probe.permissionError = null;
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
});

describe('unit Settings ownership and permission entry', () => {
  it('keeps name, plate and VIN out of the camera write and saves those fields alone', async () => {
    probe.send.mockResolvedValue(unit);
    renderToStaticMarkup(<Settings />);
    expect(probe.headerRight).toBeDefined();
    if (probe.headerRight) renderToStaticMarkup(probe.headerRight());
    await probe.buttons.find((button) => button.label === 'Save')?.onPress();
    expect(probe.send).toHaveBeenCalledWith({
      params: { id: unit.id },
      body: { name: unit.name, plate: unit.plate, vin: unit.vin },
    });
    expect(probe.back).toHaveBeenCalledOnce();
  });

  it('retains entered fields after a mounted permission failure, but blocks new writes', async () => {
    let widget!: ReactTestRenderer;
    await act(async () => {
      widget = create(<Settings />);
    });
    await act(async () => {
      probe.fields.findLast((field) => field.label === 'Name')?.onChangeText?.('Draft unit');
    });
    await act(async () => {
      probe.fields
        .findLast((field) => field.accessibilityLabel === 'Name of channel 1')
        ?.onChangeText?.('Draft channel');
    });
    const detachedCameraSave = probe.buttons.findLast((button) => button.label === 'Save camera');
    probe.permissionError =
      'Access could not be read. Permission controls are unavailable. Offline';
    probe.fields.length = 0;
    probe.rows.length = 0;
    probe.buttons.length = 0;
    await act(async () => widget.update(<Settings />));
    expect(probe.fields.findLast((field) => field.label === 'Name')?.value).toBe('Draft unit');
    expect(
      probe.fields.findLast((field) => field.accessibilityLabel === 'Name of channel 1')?.value,
    ).toBe('Draft channel');
    await act(async () => {
      probe.fields.findLast((field) => field.label === 'Name')?.onChangeText?.('Not permitted');
      probe.fields
        .findLast((field) => field.accessibilityLabel === 'Name of channel 1')
        ?.onChangeText?.('Not permitted');
    });
    expect(probe.fields.findLast((field) => field.label === 'Name')?.value).toBe('Draft unit');
    expect(
      probe.fields.findLast((field) => field.accessibilityLabel === 'Name of channel 1')?.value,
    ).toBe('Draft channel');
    expect(probe.headerRight).toBeUndefined();
    expect(probe.buttons.some((button) => button.label === 'Save camera')).toBe(false);
    await act(async () => detachedCameraSave?.onPress?.());
    expect(probe.send).not.toHaveBeenCalled();
    expect(JSON.stringify(widget.toJSON())).toContain(probe.permissionError);
    probe.permissionError = null;
    probe.fields.length = 0;
    probe.rows.length = 0;
    probe.buttons.length = 0;
    await act(async () => widget.update(<Settings />));
    expect(probe.fields.findLast((field) => field.label === 'Name')?.value).toBe('Draft unit');
    expect(
      probe.fields.findLast((field) => field.accessibilityLabel === 'Name of channel 1')?.value,
    ).toBe('Draft channel');
    expect(probe.headerRight).toBeDefined();
    expect(probe.buttons.some((button) => button.label === 'Save camera')).toBe(true);
    await act(async () => widget.unmount());
    probe.permissionError =
      'Access could not be read. Permission controls are unavailable. Offline';
    probe.fields.length = 0;
    await act(async () => {
      widget = create(<Settings />);
    });
    expect(probe.fields).toEqual([]);
    expect(JSON.stringify(widget.toJSON())).toContain(probe.permissionError);
    await act(async () => widget.unmount());
  });

  it('opens a reader to readable unit and camera information with neither Save', () => {
    probe.canWrite = false;
    const markup = renderToStaticMarkup(<Settings />);
    expect(markup).toContain(unit.name);
    expect(markup).toContain('Camera count');
    expect(markup).toContain('Needs attention');
    expect(markup).not.toContain('Save');
    expect(probe.headerRight).toBeUndefined();
    expect(probe.buttons).toEqual([]);
  });
});
