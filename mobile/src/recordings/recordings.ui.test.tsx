import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api/client';
import { dayWindow } from '@/lib/readerTime';
import Recordings from '../../app/(app)/(fleet)/unit/[id]/recordings';

type Choice = { value: string; label: string };
type Props = Record<string, unknown> & { children?: ReactNode };
const probe = vi.hoisted(() => ({
  id: 'unit-1',
  day: '2026-03-29',
  reads: {} as Record<string, Record<string, unknown>>,
  loads: [] as { path: string; options: Record<string, unknown> }[],
  chips: [] as {
    label: string;
    onChoose: (value: string | null) => void;
    choices: Choice[];
    chosen?: string;
  }[],
  buttons: [] as { label: string; onPress: () => void; busy?: boolean }[],
  fields: [] as { value: string; onChangeText: (value: string) => void }[],
  frame: vi.fn(),
  lost: vi.fn(),
}));
vi.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useLocalSearchParams: () => ({ id: probe.id, day: probe.day }),
  router: { setParams: vi.fn() },
}));
vi.mock('@/api/hooks', () => ({
  useLoad: (path: string, options: Record<string, unknown>) => {
    probe.loads.push({ path, options });
    return probe.reads[path];
  },
}));
vi.mock('@/api/session', () => ({
  useSession: () => ({
    base: 'https://fleet.example.com',
    lost: probe.lost,
    readerTimezone: 'Europe/Berlin',
    me: { role: 'viewer' },
  }),
}));
vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  receive: probe.frame,
}));
vi.mock('react-native', () => ({
  Image: (props: Props & { source: { uri: string }; accessibilityLabel: string }) => (
    <img
      // The native component supplies this callback at runtime, not the test dependency.
      // JSX's img role is the readable equivalent of the native image here.
      src={props.source.uri}
      alt={props.accessibilityLabel}
      onError={props.onError as () => void}
      data-testid={props.testID}
    />
  ),
  StyleSheet: { hairlineWidth: 1 },
  View: ({ children, accessibilityLabel }: Props & { accessibilityLabel?: string }) => (
    <div data-label={accessibilityLabel}>{children}</div>
  ),
}));
vi.mock('@/ui', () => ({
  Button: (props: { label: string; onPress: () => void; busy?: boolean }) => {
    probe.buttons.push(props);
    return (
      <button type="button" onClick={props.onPress}>
        {props.label}
      </button>
    );
  },
  Busy: ({ label }: { label: string }) => <span>{label}</span>,
  Chips: (props: {
    label: string;
    onChoose: (value: string | null) => void;
    choices: Choice[];
    chosen?: string;
  }) => {
    probe.chips.push(props);
    return null;
  },
  Empty: ({ children }: Props) => <section>{children}</section>,
  Field: (props: { value: string; onChangeText: (value: string) => void }) => {
    probe.fields.push(props);
    return null;
  },
  Frame: ({ children }: Props) => <div>{children}</div>,
  Group: ({ children, title, note }: Props & { title?: string; note?: string }) => (
    <section>
      {title}
      {children}
      {note}
    </section>
  ),
  Inset: ({ children }: Props) => <div>{children}</div>,
  ListRow: ({
    title,
    subtitle,
    value,
    onPress,
  }: {
    title: string;
    subtitle?: string;
    value?: string;
    onPress?: () => void;
  }) => (
    <button type="button" onClick={onPress}>
      {title}
      {subtitle}
      {value}
    </button>
  ),
  Page: ({ children }: Props) => <main>{children}</main>,
  Refusal: ({ children }: Props) => <aside>{children}</aside>,
  Txt: ({ children }: Props) => <span>{children}</span>,
}));

const reading = (data: unknown, more: Record<string, unknown> = {}) => ({
  data,
  error: null,
  cause: null,
  loading: false,
  pending: false,
  reload: vi.fn(),
  ...more,
});
const mounted: ReactTestRenderer[] = [];
async function show() {
  let screen: ReactTestRenderer | undefined;
  await act(async () => {
    screen = create(<Recordings />);
  });
  if (!screen) throw new Error('Screen did not mount');
  mounted.push(screen);
  return screen;
}
const tapRead = async () => {
  await act(async () =>
    probe.buttons.findLast((button) => button.label === 'Read still')?.onPress(),
  );
};
const onlySignal = () => {
  const call = probe.frame.mock.calls[0];
  if (!call) throw new Error('The JPEG byte read was not made');
  return (call[3] as { signal: AbortSignal }).signal;
};
const channels = [
  { name: 'Front', on: true },
  { name: 'Rear', on: true },
];
const unit = { id: 'unit-1', name: 'Evidence vehicle', channels };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-03-30T12:00:00.000Z'));
  probe.id = 'unit-1';
  probe.day = '2026-03-29';
  probe.loads = [];
  probe.chips = [];
  probe.buttons = [];
  probe.fields = [];
  probe.frame.mockReset();
  probe.reads = {
    '/v1/vehicles/{id}': reading(unit),
    '/v1/vehicles/{vehicleId}/sd': reading({ clips: [] }),
  };
});
afterEach(async () => {
  for (const screen of mounted.splice(0)) await act(async () => screen.unmount());
  vi.useRealTimers();
});

describe('recordings route', () => {
  it('composes its actual unit, DST-local window and every-channel clips for a viewer', async () => {
    const screen = await show();
    expect(probe.loads.find(({ path }) => path === '/v1/vehicles/{vehicleId}/sd')?.options).toEqual(
      {
        params: { vehicleId: 'unit-1' },
        query: dayWindow('2026-03-29', 'Europe/Berlin'),
        resetOnKeyChange: true,
      },
    );
    expect(JSON.stringify(screen.toJSON())).toContain('No recordings returned');
    probe.day = '2026-10-25';
    await show();
    const requests = probe.loads.filter(({ path }) => path === '/v1/vehicles/{vehicleId}/sd');
    expect(requests.at(-1)?.options.query).toEqual(dayWindow('2026-10-25', 'Europe/Berlin'));
    expect(requests.at(-1)?.options.resetOnKeyChange).toBe(true);
  });

  it('shows returned channel sizes and times, not a queued or Live state', async () => {
    probe.reads['/v1/vehicles/{vehicleId}/sd'] = reading({
      clips: [
        {
          channel: 1,
          begin: '2026-03-28T23:05:06.000Z',
          end: '2026-03-28T23:06:07.000Z',
          sizeBytes: 1234,
        },
        {
          channel: 2,
          begin: '2026-03-29T01:05:06.000Z',
          end: '2026-03-29T01:06:07.000Z',
          sizeBytes: 2000,
        },
      ],
    });
    const page = JSON.stringify((await show()).toJSON());
    expect(page).toContain('Channel 1');
    expect(page).toContain('Channel 2');
    expect(page).toContain('00:05:06–00:06:07');
    expect(page).toContain('03:05:06–03:06:07');
    expect(page).toContain('1.2 kB');
    expect(page).toContain('2.0 kB');
    expect(page).toContain('3.2 kB');
    expect(page).toContain('across only the returned clips');
    expect(page).not.toContain('queued');
  });

  it('distinguishes an empty day, camera offline and a failed card read with retry', async () => {
    probe.reads['/v1/vehicles/{vehicleId}/sd'] = reading({ clips: [], offline: true });
    const screen = await show();
    expect(JSON.stringify(screen.toJSON())).toContain('Camera is offline');
    expect(JSON.stringify(screen.toJSON())).not.toContain('No recordings returned');
    probe.reads['/v1/vehicles/{vehicleId}/sd'] = reading(null, {
      error: 'refused',
      cause: new ApiError(503, 'gateway unavailable'),
    });
    expect(JSON.stringify((await show()).toJSON())).toContain('gateway unavailable');
    expect(JSON.stringify((await show()).toJSON())).toContain('503');
  });

  it('aborts a selected channel read and accepts neither its late image nor refusal', async () => {
    const late = Promise.withResolvers<{ uri: string; byteCount: number }>();
    probe.frame.mockReturnValueOnce(late.promise);
    const screen = await show();
    await act(async () => probe.fields.at(-1)?.onChangeText('02:30:05'));
    await tapRead();
    const signal = onlySignal();
    expect(signal.aborted).toBe(false);
    await act(async () =>
      probe.chips.findLast(({ label }) => label === 'Still channel')?.onChoose('2'),
    );
    expect(signal.aborted).toBe(true);
    expect(probe.frame).toHaveBeenCalledOnce();
    await act(async () => late.resolve({ uri: 'data:image/jpeg;base64,old', byteCount: 3 }));
    expect(screen.root.findAllByProps({ testID: 'returned-frame' })).toHaveLength(0);
    expect(JSON.stringify(screen.toJSON())).not.toContain('old');
    expect(probe.reads['/v1/vehicles/{vehicleId}/sd']).toBeDefined();
  });

  it('cancels a pending read when the linked day changes, even if a later answer resolves', async () => {
    const late = Promise.withResolvers<{ uri: string; byteCount: number }>();
    probe.frame.mockReturnValueOnce(late.promise);
    const screen = await show();
    await tapRead();
    const signal = onlySignal();
    expect(signal.aborted).toBe(false);
    probe.day = '2026-10-25';
    await act(async () => screen.update(<Recordings />));
    expect(signal.aborted).toBe(true);
    await act(async () => late.resolve({ uri: 'data:image/jpeg;base64,old', byteCount: 3 }));
    expect(screen.root.findAllByProps({ testID: 'returned-frame' })).toHaveLength(0);
    expect(probe.loads.at(-1)?.options.query).toEqual(dayWindow('2026-10-25', 'Europe/Berlin'));
  });

  it('offers exactly the unit channels, including off and sixteen-channel units', async () => {
    await show();
    const offered = probe.chips.findLast(({ label }) => label === 'Still channel');
    expect(offered?.choices.map((choice) => choice.label)).toEqual(['Front', 'Rear']);
    probe.reads['/v1/vehicles/{id}'] = reading({
      ...unit,
      channels: [
        { name: 'Front', on: true },
        { name: 'Rear', on: false },
      ],
    });
    await show();
    expect(
      probe.chips
        .findLast(({ label }) => label === 'Still channel')
        ?.choices.map((choice) => choice.label),
    ).toEqual(['Front', 'Rear · Off']);
    const sixteen = Array.from({ length: 16 }, (_, index) => ({
      name: `Camera ${index + 1}`,
      on: true,
    }));
    probe.reads['/v1/vehicles/{id}'] = reading({ ...unit, channels: sixteen });
    await show();
    expect(
      probe.chips
        .findLast(({ label }) => label === 'Still channel')
        ?.choices.map((choice) => choice.value),
    ).toEqual(sixteen.map((_, index) => String(index + 1)));
    const start = probe.chips.length;
    const buttons = probe.buttons.length;
    probe.reads['/v1/vehicles/{id}'] = reading({ ...unit, channels: [] });
    const screen = await show();
    expect(probe.chips.slice(start).some(({ label }) => label === 'Still channel')).toBe(false);
    expect(probe.buttons.slice(buttons).some(({ label }) => label === 'Read still')).toBe(false);
    expect(JSON.stringify(screen.toJSON())).toContain('This unit has no camera channels');
  });

  it('resets and reconciles a selected channel when the active unit changes', async () => {
    const late = Promise.withResolvers<{ uri: string; byteCount: number }>();
    probe.frame.mockReturnValueOnce(late.promise);
    probe.frame.mockResolvedValueOnce({ uri: 'data:image/jpeg;base64,current', byteCount: 10 });
    const screen = await show();
    await act(async () =>
      probe.chips.findLast(({ label }) => label === 'Still channel')?.onChoose('2'),
    );
    await tapRead();
    const signal = onlySignal();
    probe.id = 'unit-2';
    probe.reads['/v1/vehicles/{id}'] = reading({
      id: 'unit-2',
      name: 'Smaller vehicle',
      channels: [{ name: 'Only camera', on: true }],
    });
    await act(async () => screen.update(<Recordings />));
    expect(signal.aborted).toBe(true);
    expect(probe.chips.findLast(({ label }) => label === 'Still channel')).toMatchObject({
      chosen: '1',
    });
    await tapRead();
    expect(probe.frame).toHaveBeenLastCalledWith(
      'https://fleet.example.com',
      'get',
      '/v1/vehicles/{vehicleId}/frame',
      {
        params: { vehicleId: 'unit-2' },
        query: { channel: 1, at: expect.any(String) },
        signal: expect.any(AbortSignal),
      },
      expect.any(Function),
    );
    await act(async () => late.resolve({ uri: 'data:image/jpeg;base64,old', byteCount: 3 }));
    expect(screen.root.findByProps({ testID: 'returned-frame' }).props.source.uri).toContain(
      'current',
    );
    const start = probe.buttons.length;
    probe.reads['/v1/vehicles/{id}'] = reading({ ...unit, id: 'unit-2', channels: [] });
    await act(async () => screen.update(<Recordings />));
    expect(probe.buttons.slice(start).some(({ label }) => label === 'Read still')).toBe(false);
    expect(probe.frame).toHaveBeenCalledTimes(2);
    expect(screen.root.findAllByProps({ testID: 'returned-frame' })).toHaveLength(0);
  });

  it('withholds pending and late frames across a zero-channel refresh until a new read', async () => {
    const late = Promise.withResolvers<{ uri: string; byteCount: number }>();
    probe.frame.mockResolvedValue({ uri: 'data:image/jpeg;base64,new', byteCount: 10 });
    probe.frame.mockReturnValueOnce(late.promise);
    const screen = await show();
    await tapRead();
    const buttonCount = probe.buttons.length;
    const signal = onlySignal();
    probe.reads['/v1/vehicles/{id}'] = reading({ ...unit, channels: [] });
    await act(async () => screen.update(<Recordings />));
    expect(signal.aborted).toBe(true);
    expect(probe.buttons.slice(buttonCount).some(({ label }) => label === 'Read still')).toBe(
      false,
    );
    probe.reads['/v1/vehicles/{id}'] = reading({
      ...unit,
      channels: [{ name: 'Front', on: true }],
    });
    await act(async () => screen.update(<Recordings />));
    await act(async () => late.resolve({ uri: 'data:image/jpeg;base64,old', byteCount: 3 }));
    expect(screen.root.findAllByProps({ testID: 'returned-frame' })).toHaveLength(0);
    expect(probe.chips.findLast(({ label }) => label === 'Still channel')).toMatchObject({
      chosen: '1',
    });
    await tapRead();
    expect(probe.frame).toHaveBeenCalledTimes(2);
    const next = probe.frame.mock.calls[1];
    if (!next) throw new Error('The restored channel did not start a new read');
    expect((next[3] as { query: { channel: number } }).query.channel).toBe(1);
    expect(screen.root.findByProps({ testID: 'returned-frame' }).props.source.uri).toContain('new');
  });

  it('keeps a second frame attempt busy and rejects a third tap until that read settles', async () => {
    probe.frame.mockResolvedValue({ uri: 'data:image/jpeg;base64,initial', byteCount: 10 });
    probe.frame.mockResolvedValueOnce({ uri: 'data:image/jpeg;base64,first', byteCount: 10 });
    const screen = await show();
    await tapRead();
    expect(screen.root.findByProps({ testID: 'returned-frame' })).toBeDefined();
    const second = Promise.withResolvers<{ uri: string; byteCount: number }>();
    probe.frame.mockReturnValueOnce(second.promise);
    await tapRead();
    expect(screen.root.findAllByProps({ testID: 'returned-frame' })).toHaveLength(0);
    expect(probe.buttons.findLast(({ label }) => label === 'Read still')?.busy).toBe(true);
    await tapRead();
    expect(probe.frame).toHaveBeenCalledTimes(2);
    await act(async () => second.resolve({ uri: 'data:image/jpeg;base64,second', byteCount: 10 }));
    probe.frame.mockResolvedValueOnce({ uri: 'data:image/jpeg;base64,third', byteCount: 10 });
    await tapRead();
    expect(probe.frame).toHaveBeenCalledTimes(3);
    expect(screen.root.findByProps({ testID: 'returned-frame' }).props.source.uri).toContain(
      'third',
    );
  });

  it('shows the acquired JPEG with unit, channel and exact reader second, then clears it on refusal', async () => {
    probe.day = '2026-10-25';
    probe.frame.mockResolvedValueOnce({
      uri: 'data:image/jpeg;base64,acquired',
      byteCount: 165_000,
    });
    const screen = await show();
    await act(async () => probe.fields.at(-1)?.onChangeText('02:30:05'));
    await tapRead();
    expect(probe.frame).toHaveBeenCalledWith(
      'https://fleet.example.com',
      'get',
      '/v1/vehicles/{vehicleId}/frame',
      {
        params: { vehicleId: 'unit-1' },
        query: { channel: 1, at: '2026-10-25T00:30:05.000Z' },
        signal: expect.any(AbortSignal),
      },
      expect.any(Function),
    );
    const image = screen.root.findByProps({ testID: 'returned-frame' });
    expect(image.props.source.uri).toContain('acquired');
    expect(image.props.accessibilityLabel).toContain(
      'Evidence vehicle, Front, 02:30:05, Europe/Berlin',
    );
    expect(JSON.stringify(screen.toJSON())).toContain('165 kB');
    probe.frame.mockRejectedValueOnce(new ApiError(404, 'the card holds nothing then'));
    await tapRead();
    const page = JSON.stringify(screen.toJSON());
    expect(page).toContain('the card holds nothing then');
    expect(page).toContain('(404)');
    expect(page).not.toContain('acquired');
    expect(screen.root.findAllByProps({ testID: 'returned-frame' })).toHaveLength(0);
  });

  it('clears the image when the decoder rejects it and clears a failed image before retry', async () => {
    probe.frame.mockResolvedValueOnce({ uri: 'data:image/jpeg;base64,acquired', byteCount: 10 });
    const screen = await show();
    await tapRead();
    await act(async () => screen.root.findByProps({ testID: 'returned-frame' }).props.onError());
    expect(screen.root.findAllByProps({ testID: 'returned-frame' })).toHaveLength(0);
    expect(JSON.stringify(screen.toJSON())).toContain('The returned JPEG cannot be displayed');
    probe.frame.mockResolvedValueOnce({ uri: 'data:image/jpeg;base64,retried', byteCount: 10 });
    await act(async () =>
      probe.buttons.findLast((button) => button.label === 'Try again')?.onPress(),
    );
    expect(screen.root.findByProps({ testID: 'returned-frame' }).props.source.uri).toContain(
      'retried',
    );
  });

  it('names a refused unit read accurately', async () => {
    probe.reads['/v1/vehicles/{id}'] = reading(null, {
      error: 'refused',
      cause: new ApiError(403, 'The unit is unavailable in this install.'),
    });
    const unitPage = JSON.stringify((await show()).toJSON());
    expect(unitPage).toContain('refused the unit read (403)');
    expect(unitPage).not.toContain('refused the card read');
  });

  it('does not offer retry while the local second is malformed', async () => {
    const screen = await show();
    await act(async () => probe.fields.at(-1)?.onChangeText('not a time'));
    await tapRead();
    const page = JSON.stringify(screen.toJSON());
    expect(page).toContain('Use a local time in HH:mm:ss format.');
    expect(page).not.toContain('Try again');
    expect(probe.frame).not.toHaveBeenCalled();
  });
});
