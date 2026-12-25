import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api/client';
import TripScreen from '../../app/(app)/(fleet)/unit/[id]/trip';
import { THREAD, TRIP } from './fixtures';

type Children = { children?: ReactNode };
type Row = {
  title: string;
  subtitle?: string;
  value?: string;
  onPress?: () => void;
  untruncated?: boolean;
};
type Reading = {
  data: unknown;
  error: string | null;
  cause: unknown;
  loading: boolean;
  pending: boolean;
  revision: number;
  generation: () => number;
  reload: ReturnType<typeof vi.fn>;
};
type SendReading = { busy: boolean; error: string | null; send: ReturnType<typeof vi.fn> };

const probe = vi.hoisted(() => ({
  params: { id: 'unit-1', day: '2026-03-29', begin: '2026-03-28T22:45:00.000Z' } as {
    id: string;
    day: string;
    begin?: string;
  },
  allowed: ['card.write'] as string[],
  reads: {} as Record<string, Reading>,
  writes: {} as Record<string, SendReading>,
  loads: [] as Array<{ path: string; options?: Record<string, unknown> }>,
  rows: [] as Row[],
  purposes: [] as Array<{ chosen: string; onChoose: (value: string) => void }>,
  fields: [] as Array<{ value: string; onChangeText: (text: string) => void }>,
  buttons: [] as Array<{ label: string; onPress: () => void }>,
  maps: [] as Array<{ points: unknown[] }>,
  push: vi.fn(),
  replace: vi.fn(),
  setParams: vi.fn(),
}));
let readGeneration: number | null = null;
let readRevision = 0;
const reading = (data: unknown, overrides: Partial<Reading> = {}): Reading => {
  const revision = ++readRevision;
  return {
    data,
    error: null,
    cause: null,
    loading: false,
    pending: false,
    revision,
    generation: () => readGeneration ?? revision,
    reload: vi.fn(),
    ...overrides,
  };
};

vi.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useLocalSearchParams: () => probe.params,
  router: { push: probe.push, replace: probe.replace, setParams: probe.setParams },
}));
vi.mock('@/api/access', () => ({
  useAccess: () => ({
    can: (action: string) => probe.allowed.includes(action),
    error: null,
  }),
}));
vi.mock('@/api/hooks', () => ({
  useLoad: (path: string, options?: Record<string, unknown>) => {
    probe.loads.push({ path, options });
    return probe.reads[path] ?? reading(null, { loading: true, pending: true });
  },
  useSend: (_method: string, path: string) =>
    probe.writes[path] ?? { busy: false, error: null, send: vi.fn() },
}));
vi.mock('@/api/session', () => ({
  useSession: () => ({
    measurement: { speed: 'kmh' },
    readerTimezone: 'Europe/Berlin',
  }),
}));
vi.mock('@/map', () => ({
  TrackMap: (props: { points: unknown[] }) => {
    probe.maps.push(props);
    return <div data-testid="route-map" />;
  },
}));
vi.mock('@/navigation/RecordMissing', () => ({
  RecordMissing: ({ children }: Children) => <section>{children}</section>,
}));
vi.mock('@/lib/feel', () => ({ feel: { done: vi.fn(), refused: vi.fn() } }));
vi.mock('@/theme', () => ({ GUTTER: 16 }));
vi.mock('@/ui', () => ({
  Busy: ({ label }: { label: string }) => <section>{label}</section>,
  Button: (props: { label: string; onPress: () => void; disabled?: boolean }) => {
    probe.buttons.push({ label: props.label, onPress: props.onPress });
    return (
      <button type="button" disabled={props.disabled}>
        {props.label}
      </button>
    );
  },
  Empty: ({ children }: Children) => <section>{children}</section>,
  Field: (props: { label: string; value: string; onChangeText: (text: string) => void }) => {
    probe.fields.push({ value: props.value, onChangeText: props.onChangeText });
    return <input aria-label={props.label} value={props.value} readOnly />;
  },
  Frame: ({ children }: Children) => <section>{children}</section>,
  Group: ({ title, note, children }: Children & { title?: string; note?: string }) => (
    <section>
      {title}
      {children}
      {note}
    </section>
  ),
  Inset: ({ children }: Children) => <div>{children}</div>,
  ListRow: (props: Row) => {
    probe.rows.push(props);
    return (
      <button type="button" onClick={props.onPress}>
        {props.title}
        {props.subtitle}
        {props.value}
      </button>
    );
  },
  Page: ({ children }: Children) => <main>{children}</main>,
  Refusal: ({ children }: Children) => (children ? <aside>{children}</aside> : null),
  Segments: (props: {
    chosen: string;
    onChoose: (value: string) => void;
    choices: Array<{ value: string; label: string }>;
  }) => {
    probe.purposes.push(props);
    return <section>{props.choices.map((choice) => choice.label).join(' ')}</section>;
  },
  Txt: ({ children }: Children) => <span>{children}</span>,
}));

const COMMENTS = '/v1/vehicles/{id}/trips/comments';
const PURPOSE = '/v1/vehicles/{id}/trips/purpose';
const TRIPS = '/v1/vehicles/{id}/trips';
const THREAD_PATH = '/v1/vehicles/{id}/trips/thread';
const TRACK = '/v1/vehicles/{id}/track';
const threadList = () =>
  probe.reads[TRIPS]?.data as { trips: Array<{ id: string; begin: string }> };
const markup = () => {
  const page = renderToStaticMarkup(<TripScreen />);
  screen?.unmount();
  return page;
};
let screen: ReactTestRenderer;
const open = async () => {
  await act(async () => {
    screen = create(<TripScreen />);
  });
  return screen;
};
const press = async (label: string) => {
  const button = probe.buttons.findLast((entry) => entry.label === label);
  expect(button).toBeDefined();
  await act(async () => button?.onPress());
};

beforeEach(() => {
  readGeneration = null;
  readRevision = 0;
  probe.params = { id: 'unit-1', day: '2026-03-29', begin: TRIP.begin };
  probe.allowed = ['card.write'];
  probe.loads.length = 0;
  probe.rows.length = 0;
  probe.purposes.length = 0;
  probe.fields.length = 0;
  probe.buttons.length = 0;
  probe.maps.length = 0;
  probe.push.mockReset();
  probe.replace.mockReset();
  probe.setParams.mockReset();
  vi.clearAllMocks();
  probe.reads = {
    [TRIPS]: reading({ trips: [TRIP] }),
    [THREAD_PATH]: reading(THREAD),
    [TRACK]: reading({ points: [] }),
  };
  probe.writes = {
    [COMMENTS]: { busy: false, error: null, send: vi.fn().mockResolvedValue({ id: 'new-line' }) },
    [PURPOSE]: {
      busy: false,
      error: null,
      send: vi.fn().mockResolvedValue({ purpose: 'private' }),
    },
  };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});

describe('trip screen', () => {
  it('asks by begin, shows every returned fact and unknown optional values', () => {
    expect(markup()).toContain('Unknown');
    expect(markup()).toContain('12 Harbour Road');
    expect(probe.rows.some((row) => row.title === 'Maximum speed' && row.value === '88 km/h')).toBe(
      true,
    );
    expect(probe.rows.some((row) => row.title === 'Average speed' && row.value === '54 km/h')).toBe(
      true,
    );
    expect(probe.rows.some((row) => row.title === 'Estimated CO₂' && row.value === '7.4 kg')).toBe(
      true,
    );
    expect(probe.loads).toContainEqual({
      path: TRIPS,
      options: {
        params: { id: 'unit-1' },
        query: { day: '2026-03-29' },
        skip: false,
        trackLifecycle: true,
      },
    });
    expect(probe.loads).toContainEqual({
      path: THREAD_PATH,
      options: { params: { id: 'unit-1' }, query: { begin: TRIP.begin }, skip: false },
    });
    expect(probe.loads).toContainEqual({
      path: TRACK,
      options: { params: { id: 'unit-1' }, query: { from: TRIP.begin, to: TRIP.end }, skip: false },
    });
  });

  it('shows no positions and keeps facts readable when the chronology partially fails', () => {
    probe.reads[THREAD_PATH] = reading(THREAD, { error: 'Thread is offline', pending: false });
    const page = markup();
    expect(page).toContain('No positions were recorded.');
    expect(page).toContain('Thread is offline');
    expect(page).toContain('Delivery was left at reception.');

    probe.reads[TRIPS] = reading(null, {
      cause: new ApiError(404, 'missing'),
      error: 'missing',
      pending: false,
    });
    expect(markup()).toContain('This trip is no longer available.');
    expect(probe.replace).not.toHaveBeenCalled();
  });

  it('labels real purpose payloads, including a cleared purpose', () => {
    const page = markup();
    expect(page).toContain('Purpose changed to Business');
    expect(page).toContain('Purpose changed to Private');
    expect(page).toContain('Purpose cleared');
    expect(
      probe.rows.filter((row) => row.title.startsWith('Purpose ')).map((row) => row.title),
    ).toEqual(['Purpose changed to Business', 'Purpose cleared', 'Purpose changed to Private']);
  });

  it('keeps a refused comment draft and the previous purpose', async () => {
    probe.writes[COMMENTS]!.send.mockResolvedValue(null);
    probe.writes[PURPOSE]!.send.mockResolvedValue(null);
    probe.reads[TRIPS] = reading({ trips: [{ ...TRIP, purpose: 'business' }] });
    await open();
    await act(async () => probe.fields.at(-1)?.onChangeText('Keep this unfinished note'));
    expect(probe.fields.at(-1)?.value).toBe('Keep this unfinished note');
    await press('Add comment');
    await act(async () => probe.purposes.at(-1)?.onChoose('private'));
    expect(probe.writes[COMMENTS]!.send).toHaveBeenCalledExactlyOnceWith({
      params: { id: 'unit-1' },
      body: { begin: TRIP.begin, body: 'Keep this unfinished note' },
    });
    expect(probe.writes[PURPOSE]!.send).toHaveBeenCalledExactlyOnceWith({
      params: { id: 'unit-1' },
      body: { begin: TRIP.begin, purpose: 'private' },
    });
    expect(probe.fields.at(-1)?.value).toBe('Keep this unfinished note');
    expect(probe.purposes.at(-1)?.chosen).toBe('business');
  });

  it('keeps text entered while the submitted comment waits for acknowledgement', async () => {
    let acknowledge: (answer: { id: string } | null) => void = () => {};
    const acknowledgement = new Promise<{ id: string } | null>((resolve) => {
      acknowledge = resolve;
    });
    probe.writes[COMMENTS]!.send.mockReturnValue(acknowledgement);
    await open();
    await act(async () => probe.fields.at(-1)?.onChangeText('first'));
    const posting = probe.buttons.findLast((button) => button.label === 'Add comment');
    let completion: Promise<void> | undefined;
    await act(async () => {
      completion = Promise.resolve(posting?.onPress());
    });
    await act(async () => probe.fields.at(-1)?.onChangeText('first second'));
    await act(async () => acknowledge({ id: 'slow-line' }));
    await completion;
    expect(probe.writes[COMMENTS]!.send).toHaveBeenCalledExactlyOnceWith({
      params: { id: 'unit-1' },
      body: { begin: TRIP.begin, body: 'first' },
    });
    expect(probe.fields.at(-1)?.value).toBe('first second');
    expect(probe.reads[THREAD_PATH]?.reload).toHaveBeenCalled();
    expect(probe.reads[TRIPS]?.reload).toHaveBeenCalled();
  });

  it('clears an accepted comment and applies a null purpose only after acknowledgement', async () => {
    probe.writes[PURPOSE]!.send.mockResolvedValue({ purpose: null });
    probe.reads[TRIPS] = reading({ trips: [{ ...TRIP, purpose: 'private' }] });
    await open();
    await act(async () => probe.fields.at(-1)?.onChangeText('Accepted note'));
    await press('Add comment');
    await act(async () => probe.purposes.at(-1)?.onChoose('unset'));
    expect(probe.writes[COMMENTS]!.send).toHaveBeenCalledExactlyOnceWith({
      params: { id: 'unit-1' },
      body: { begin: TRIP.begin, body: 'Accepted note' },
    });
    expect(probe.fields.at(-1)?.value).toBe('');
    expect(probe.purposes.at(-1)?.chosen).toBe('unset');
    expect(probe.writes[PURPOSE]!.send).toHaveBeenCalledWith({
      params: { id: 'unit-1' },
      body: { begin: TRIP.begin, purpose: null },
    });
    expect(probe.reads[TRIPS]?.reload).toHaveBeenCalled();
    expect(probe.reads[THREAD_PATH]?.reload).toHaveBeenCalled();
  });

  it('is read-only without card.write and never offers either write', () => {
    probe.allowed = [];
    const page = markup();
    expect(page).toContain('Read only without card.write.');
    expect(page).not.toContain('Trip comment');
    expect(page).not.toContain('Add comment');
    expect(probe.purposes).toHaveLength(0);
  });

  it('opens an event from chronology by its exact ID', async () => {
    await open();
    const event = probe.rows.find((row) => row.title === 'Harsh brake');
    await act(async () => event?.onPress?.());
    expect(probe.push).toHaveBeenCalledExactlyOnceWith({
      pathname: '/event/[id]',
      params: { id: 'event-exact-id' },
    });
  });

  it.each([
    [
      'a 404',
      () => {
        probe.reads[THREAD_PATH] = reading(null, {
          error: 'No trip',
          cause: new ApiError(404, 'missing'),
        });
      },
    ],
    [
      'a recalculated-away beginning',
      () => {
        probe.reads[TRIPS] = reading({ trips: [{ ...TRIP, begin: '2026-03-29T02:00:00.000Z' }] });
      },
    ],
  ])('returns to the local day after %s', async (_name, arrange) => {
    arrange();
    await open();
    expect(probe.replace).toHaveBeenCalledExactlyOnceWith({
      pathname: '/unit/[id]/track',
      params: { id: 'unit-1', day: '2026-03-29' },
    });
  });

  it('still opens after the reread changes only the recalculation-owned ID', () => {
    probe.reads[TRIPS] = reading({ trips: [{ ...TRIP, id: 'new-interval-id' }] });
    expect(markup()).toContain('12 Harbour Road');
    expect(probe.replace).not.toHaveBeenCalled();
    const threads = threadList().trips;
    const thread = threads.find((candidate) => candidate.begin === TRIP.begin);
    expect(thread).toBeDefined();
    expect(thread?.id).toBe('new-interval-id');
  });

  it('does not claim an empty route while a changed trip window is pending', () => {
    probe.reads[TRACK] = reading(
      { points: [{ at: TRIP.begin, lat: 52.5, lng: 13.4 }] },
      {
        pending: true,
      },
    );
    const page = markup();
    expect(page).toContain('Asking for the route…');
    expect(page).not.toContain('No positions were recorded.');
    expect(probe.maps).toHaveLength(0);
  });

  it('retires an acknowledged purpose only after a later successful trip reread', async () => {
    let acknowledge!: (answer: { purpose: 'private' }) => void;
    probe.writes[PURPOSE]!.send.mockReturnValue(
      new Promise<{ purpose: 'private' }>((resolve) => {
        acknowledge = resolve;
      }),
    );
    await open();
    await act(async () => probe.purposes.at(-1)?.onChoose('private'));
    // A focus or poll begun before the acknowledgement can complete before its state commits.
    probe.reads[TRIPS] = reading({ trips: [{ ...TRIP, purpose: 'business' }] });
    readGeneration = probe.reads[TRIPS]!.revision;
    await act(async () => acknowledge({ purpose: 'private' }));
    await act(async () => screen.update(<TripScreen />));
    expect(probe.purposes.at(-1)?.chosen).toBe('private');
    probe.reads[TRIPS] = reading({ trips: [{ ...TRIP, purpose: 'business' }] }, { pending: true });
    await act(async () => screen.update(<TripScreen />));
    expect(probe.purposes.at(-1)?.chosen).toBe('private');
    probe.reads[TRIPS] = reading(
      { trips: [{ ...TRIP, purpose: 'business' }] },
      { error: 'Offline' },
    );
    await act(async () => screen.update(<TripScreen />));
    expect(probe.purposes.at(-1)?.chosen).toBe('private');
    probe.reads[TRIPS] = reading({ trips: [{ ...TRIP, purpose: null }] });
    await act(async () => screen.update(<TripScreen />));
    expect(probe.purposes.at(-1)?.chosen).toBe('unset');
  });

  it('keeps a purpose through a pre-ack read completion and a failed following refresh', async () => {
    let acknowledge!: (answer: { purpose: 'private' }) => void;
    probe.writes[PURPOSE]!.send.mockReturnValue(
      new Promise<{ purpose: 'private' }>((resolve) => {
        acknowledge = resolve;
      }),
    );
    await open();
    const generationAtAck = probe.reads[TRIPS]!.revision;
    await act(async () => probe.purposes.at(-1)?.onChoose('private'));
    await act(async () => acknowledge({ purpose: 'private' }));
    // This pre-ack request resolves after acknowledgement, before the reload effect can abort it.
    probe.reads[TRIPS] = reading(
      { trips: [{ ...TRIP, purpose: 'business' }] },
      { revision: generationAtAck },
    );
    await act(async () => screen.update(<TripScreen />));
    expect(probe.purposes.at(-1)?.chosen).toBe('private');
    // Only the read that starts after acknowledgement has a newer generation.
    readGeneration = generationAtAck + 1;
    probe.reads[TRIPS] = reading(
      { trips: [{ ...TRIP, purpose: 'business' }] },
      { revision: readGeneration, error: 'Offline' },
    );
    await act(async () => screen.update(<TripScreen />));
    expect(probe.purposes.at(-1)?.chosen).toBe('private');
    probe.reads[TRIPS] = reading(
      { trips: [{ ...TRIP, purpose: null }] },
      { revision: readGeneration },
    );
    await act(async () => screen.update(<TripScreen />));
    expect(probe.purposes.at(-1)?.chosen).toBe('unset');
  });

  it('returns a missing or malformed beginning to its supplied day, but reports a real failure', async () => {
    delete (probe.params as { begin?: string }).begin;
    await open();
    expect(probe.replace).toHaveBeenCalledExactlyOnceWith({
      pathname: '/unit/[id]/track',
      params: { id: 'unit-1', day: '2026-03-29' },
    });
    await act(async () => probe.buttons.find((entry) => entry.label === 'Back')?.onPress());
    expect(probe.replace).toHaveBeenLastCalledWith({
      pathname: '/unit/[id]/track',
      params: { id: 'unit-1', day: '2026-03-29' },
    });
    probe.params = { id: 'unit-1', day: '2026-03-29', begin: 'not-an-instant' };
    await act(async () => screen.update(<TripScreen />));
    // Both unavailable addresses use the same owning day; the replace effect must not loop.
    expect(probe.replace).toHaveBeenCalledTimes(1);
    await act(async () => screen.unmount());
    probe.params = { id: 'unit-1', day: '' };
    expect(markup()).toContain('This trip is not on the install.');
    probe.params = { id: 'unit-1', day: '2026-03-29', begin: TRIP.begin };
    probe.reads[TRIPS] = reading(null, { error: 'The install is offline' });
    expect(markup()).toContain('The install could not be reached. Try again.');
    expect(markup()).not.toContain('This trip is not on the install.');
  });

  it('keeps a long saved comment fully available without a separate disclosure', () => {
    const body = `The complete comment remains available. ${'Every saved detail matters. '.repeat(30)}`;
    probe.reads[THREAD_PATH] = reading({
      ...THREAD,
      thread: [{ ...THREAD.thread[3]!, body }],
    });
    markup();
    const row = probe.rows.find((candidate) => candidate.title === body);
    expect(row).toBeDefined();
    expect(row?.untruncated).toBe(true);
  });
});
