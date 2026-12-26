import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api/client';
import type { LoadOptions } from '@/api/hooks';
import type {
  Comment,
  Event,
  EventCard,
  EventDetails,
  MediaRow,
  Readable,
  User,
} from '@/api/schema';
import { MEDIA_FILE } from '@/media/media.fixtures';
import { ThemeProvider } from '@/theme';
import EventScreen from '../../app/(app)/(queue)/event/[id]';

vi.hoisted(() => Object.assign(globalThis, { __DEV__: false, IS_REACT_ACT_ENVIRONMENT: true }));

const probe = vi.hoisted(() => ({
  canWrite: true,
  canDownload: true,
  read: vi.fn(),
  fetch: vi.fn(),
  prepareFile: vi.fn(),
  lost: vi.fn(),
  realCardRead: false,
  zone: 'UTC',
  refresh: undefined as (() => void) | undefined,
  send: vi.fn(),
  push: vi.fn(),
  ask: vi.fn(),
  buttons: [] as { label?: string; onPress?: () => void }[],
  rows: [] as {
    title?: string;
    subtitle?: string;
    value?: string;
    progress?: number;
    selected?: boolean;
    onPress?: () => void;
  }[],
  clips: [] as {
    mediaId?: string;
    kind?: MediaRow['kind'];
    contentType?: string;
    status?: MediaRow['status'];
  }[],
  fields: [] as { label?: string; value?: string; onChangeText?: (value: string) => void }[],
  options: [] as { headerRight?: () => ReactNode }[],
  thread: [] as {
    entries?: { id: string }[];
    draft?: string;
    onDraft?: (value: string) => void;
    onPost?: () => void;
    canWrite?: boolean;
  }[],
}));

vi.mock('expo-router', async () => {
  const { useEffect } = await import('react');
  return {
    Stack: {
      Screen: ({ options }: { options: { headerRight?: () => ReactNode } }) => {
        probe.options.push(options);
        return null;
      },
    },
    useFocusEffect: (effect: () => undefined | (() => void)) => useEffect(effect, [effect]),
    useLocalSearchParams: () => ({ id: 'event-1' }),
    router: { push: probe.push, back: vi.fn(), replace: vi.fn() },
  };
});
vi.mock('@/api/hooks', async () => {
  const actual = await vi.importActual<typeof import('@/api/hooks')>('@/api/hooks');
  return {
    useLoad: <P extends Readable>(path: P, options: LoadOptions<P>) => {
      const real = path === '/v1/events/{id}' && probe.realCardRead;
      // Other reads use the stable harness answer but obey the real hook's skipped lifecycle.
      const read = actual.useLoad(path, { ...options, skip: !real });
      if (real) probe.refresh = read.reload;
      return real ? read : { ...read, ...probe.read(path, options) };
    },
    useSend: (method: string, path: string) => ({
      send: (options: { body?: unknown }) => probe.send(method, path, options),
      busy: false,
      error: null,
    }),
  };
});
vi.mock('@/api/client', async () => ({
  ...(await vi.importActual<typeof import('@/api/client')>('@/api/client')),
  call: (...args: unknown[]) => probe.fetch(...args),
}));
vi.mock('@/media/file', async () => {
  const { readFailure } = await vi.importActual<typeof import('@/api/failure')>('@/api/failure');
  return {
    prepareFile: (...args: unknown[]) => probe.prepareFile(...args),
    downloadFailure: (reason: unknown) => `${readFailure(reason)} Nothing was saved or shared.`,
  };
});
vi.mock('@/api/access', () => ({
  useAccess: () => ({
    can: (action: string) =>
      action === 'card.write' ? probe.canWrite : action === 'media.download' && probe.canDownload,
  }),
}));
vi.mock('@/api/session', () => ({
  useSession: () => ({
    measurement: { speed: 'kmh' },
    base: 'https://example.invalid',
    lost: probe.lost,
    readerTimezone: probe.zone,
    me: { id: 'u-self', name: 'Reviewer' },
  }),
}));
vi.mock('@/map', () => ({ TrackMap: () => null }));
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
vi.mock('@/media', () => ({
  Clip: (props: {
    mediaId: string;
    label?: string;
    kind?: MediaRow['kind'];
    contentType?: string;
    status?: MediaRow['status'];
  }) => {
    probe.clips.push(props);
    return (
      <span>
        <Text>{`${props.label}:${props.mediaId}`}</Text>
      </span>
    );
  },
  PULL_LANDS: 'later',
  usePullClip: () => ({ pull: vi.fn(), asked: false, error: null }),
  useShareLink: () => ({ share: vi.fn(), error: null }),
}));
vi.mock('@/flows/speed', () => ({
  useSpeedAround: () => ({ values: [], error: null, mark: null }),
}));
vi.mock('@/lib/feel', () => ({
  feel: { tap: vi.fn(), select: vi.fn(), done: vi.fn(), refused: vi.fn() },
}));
vi.mock('react-native', () => ({
  ScrollView: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Pressable: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Text: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
  TextInput: () => <input />,
  StyleSheet: { create: (style: unknown) => style, hairlineWidth: 1 },
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Modal: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  NativeModules: {},
  NativeEventEmitter: vi.fn(),
  Animated: {
    Value: vi.fn(),
    timing: vi.fn(() => ({ start: vi.fn() })),
    View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  },
  Dimensions: { get: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }) },
  useColorScheme: () => 'light',
  ActivityIndicator: () => null,
  RefreshControl: () => null,
  Platform: { OS: 'ios', select: ({ ios }: { ios: unknown }) => ios },
  AppState: { currentState: 'active', addEventListener: () => ({ remove: vi.fn() }) },
}));
vi.mock('@/ui', async () => {
  const base = await vi.importActual<typeof import('@/ui')>('@/ui');
  return {
    ...base,
    Button: (props: { label?: string; onPress?: () => void }) => {
      probe.buttons.push(props);
      return <button type="button">{props.label}</button>;
    },
    ListRow: (props: {
      title?: string;
      subtitle?: string;
      value?: string;
      progress?: number;
      selected?: boolean;
      onPress?: () => void;
    }) => {
      probe.rows.push(props);
      return (
        <span>
          {props.title}
          {props.value}
        </span>
      );
    },
    Field: (props: { label?: string; value?: string; onChangeText?: (value: string) => void }) => {
      probe.fields.push(props);
      return <input />;
    },
    Thread: (props: {
      entries?: { id: string }[];
      draft?: string;
      onDraft?: (value: string) => void;
      onPost?: () => void;
      canWrite?: boolean;
    }) => {
      probe.thread.push(props);
      return (
        <div>
          <Text>Thread</Text>
        </div>
      );
    },
    ask: (title: string, choices: unknown[], choose: (at: number | null) => void) =>
      probe.ask(title, choices, choose),
  };
});

const media: MediaRow = { ...MEDIA_FILE, id: 'clip-1' };
const comments: Comment[] = [
  {
    id: 'comment',
    eventId: 'event-1',
    kind: 'comment',
    authorId: 'u-self',
    authorName: 'Reviewer',
    body: 'Watch this',
    at: '2026-12-25T12:00:00Z',
  },
  {
    id: 'status',
    eventId: 'event-1',
    kind: 'status',
    authorId: 'u-self',
    authorName: 'Reviewer',
    body: 'Now in review.',
    at: '2026-12-25T09:00:00Z',
  },
];
const user: User = {
  id: 'u-self',
  name: 'Reviewer',
  email: 'r@example.invalid',
  role: 'operator',
  twoFactor: false,
  lastSeenAt: null,
  createdAt: '2026-12-25T08:00:00Z',
};
const baseEvent: Event = {
  id: 'event-1',
  ident: 'camera-1',
  vehicleId: 'u1',
  type: 'speed',
  severity: 5,
  confidence: null,
  occurredAt: '2026-12-25T12:00:00Z',
  receivedAt: '2026-12-25T12:00:01Z',
  position: { latitude: null, longitude: null, speed: null },
  channel: 1,
  alarmNo: null,
  source: 'camera',
  detail: {},
  reviewStatus: 'new',
  reviewAt: null,
  assigneeId: null,
  outcome: null,
  weather: null,
  address: null,
  comments: 1,
};
function card(changes: Partial<Event> = {}): EventDetails {
  return {
    event: { ...baseEvent, ...changes },
    vehicleName: 'Van',
    vehiclePlate: 'VAN 1',
    clipId: media.id,
    clipIds: [media.id],
    media: [media],
    thread: comments,
    trip: { begin: '2026-12-25T11:00:00Z', end: '2026-12-25T13:00:00Z', purpose: 'business' },
    related: [
      {
        id: 'event-2',
        type: 'speed',
        occurredAt: '2026-12-25T12:01:00Z',
        reviewStatus: 'in_review',
        assigneeId: 'u-self',
        assigneeName: 'Reviewer',
      },
    ],
  };
}
let current = card();
const reload = vi.fn();
let renderer: ReactTestRenderer | undefined;
const read = () => ({
  data: current,
  loading: false,
  error: null,
  cause: null,
  pending: false,
  reload,
});
async function show() {
  await act(async () => {
    renderer = create(
      <ThemeProvider>
        <EventScreen />
      </ThemeProvider>,
    );
  });
}
function chooseState() {
  return renderToStaticMarkup(probe.options.at(-1)?.headerRight?.());
}
function openState() {
  chooseState();
  probe.buttons.at(-1)?.onPress?.();
}
function rendered() {
  return JSON.stringify(renderer?.toJSON());
}

const sent = () => {
  const call = probe.send.mock.calls.at(-1);
  if (!call) throw new Error('Review write missing');
  return (call[2] as { body: unknown }).body;
};

beforeEach(() => {
  for (const list of [
    probe.buttons,
    probe.rows,
    probe.fields,
    probe.options,
    probe.thread,
    probe.clips,
  ])
    list.length = 0;
  probe.canWrite = true;
  probe.canDownload = true;
  current = card();
  probe.realCardRead = false;
  probe.zone = 'UTC';
  probe.refresh = undefined;
  reload.mockReset();
  for (const mock of [
    probe.read,
    probe.fetch,
    probe.prepareFile,
    probe.send,
    probe.push,
    probe.ask,
    probe.lost,
  ])
    mock.mockReset();
  probe.prepareFile.mockResolvedValue(media.sizeBytes);
  probe.read.mockImplementation((path: string) =>
    path === '/v1/users' ? { ...read(), data: { users: [user] } } : read(),
  );
  probe.send.mockResolvedValue(null);
});
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
});

describe('event workflow', () => {
  it('adopts any changed public review field exactly as the server answers', async () => {
    const answer: EventCard = {
      ...current,
      event: { ...current.event, reviewStatus: 'action_needed' },
    };
    probe.send.mockResolvedValue(answer);
    await show();
    openState();
    const call = probe.ask.mock.calls.find(([title]) => title === 'Where it stands');
    await act(async () => {
      call?.[2](0);
    });
    expect(sent()).toEqual({ status: 'in_review' });
    expect(chooseState()).toContain('Action needed');
    expect(probe.send.mock.calls[0]?.[0]).toBe('post');
    expect(probe.send.mock.calls[0]?.[1]).toBe('/v1/events/{id}/review');
  });

  it('restores the prior public review on refusal instead of the chosen state', async () => {
    await show();
    openState();
    await act(async () => {
      probe.ask.mock.calls[0]?.[2](0);
    });
    expect(sent()).toEqual({ status: 'in_review' });
    expect(chooseState()).toContain('New');
  });

  it('sends one assignment, including oneself and explicit unassignment', async () => {
    probe.send.mockResolvedValue({ ...current, event: { ...current.event, assigneeId: 'u-self' } });
    await show();
    probe.rows.find((row) => row.title === 'Assignee')?.onPress?.();
    await act(async () => {
      probe.ask.mock.calls[0]?.[2](0);
    });
    expect(sent()).toEqual({ assigneeId: 'u-self' });
    probe.rows
      .filter((row) => row.title === 'Assignee')
      .at(-1)
      ?.onPress?.();
    const clear = probe.ask.mock.calls.at(-1);
    if (!clear) throw new Error('Unassign choices missing');
    expect((clear[1] as { label: string }[]).map((choice) => choice.label)).toEqual([
      'Unassign',
      'Reviewer (you)',
    ]);
    await act(async () => {
      clear?.[2](0);
    });
    expect(sent()).toEqual({ assigneeId: null });
  });

  it('saves changed outcome text, leaves untouched fields and retains the old answer on failure', async () => {
    await show();
    await act(async () => {
      probe.fields
        .find((field) => field.label === 'What came of it')
        ?.onChangeText?.('Checked yard');
    });
    await act(async () => {
      probe.buttons
        .filter((button) => button.label === 'Save outcome')
        .at(-1)
        ?.onPress?.();
    });
    expect(sent()).toEqual({ outcome: 'Checked yard' });
    expect(probe.rows.filter((row) => row.title === 'Outcome').at(-1)?.value).toBe('None');
  });

  it('orders thread oldest first and keeps the draft when comment posting fails', async () => {
    await show();
    const thread = probe.thread.at(-1);
    expect(thread?.entries?.map((entry) => entry.id)).toEqual(['status', 'comment']);
    await act(async () => {
      thread?.onDraft?.('Keep my investigation');
    });
    const draft = probe.thread.at(-1);
    await act(async () => {
      await draft?.onPost?.();
    });
    expect(probe.send.mock.calls[0]?.[2]).toEqual({
      params: { id: 'event-1' },
      body: { body: 'Keep my investigation' },
    });
    expect(probe.thread.at(-1)?.draft).toBe('Keep my investigation');
    expect(reload).not.toHaveBeenCalled();
  });

  it('hides review and comment controls and skips the users read without card.write', async () => {
    probe.canWrite = false;
    await show();
    expect(chooseState()).toBe('');
    expect(probe.thread.at(-1)?.canWrite).toBe(false);
    expect(
      probe.read.mock.calls.some(
        ([path, options]) => path === '/v1/users' && (options as { skip: boolean }).skip,
      ),
    ).toBe(true);
    expect(probe.rows.find((row) => row.title === 'Assignee')?.onPress).toBeUndefined();
  });

  it('adopts a posted comment and another person’s review returned by reload', async () => {
    await show();
    await act(async () => {
      probe.thread.at(-1)?.onDraft?.('Investigation ready');
    });
    const refreshed = card({
      reviewStatus: 'action_needed',
      assigneeId: 'someone-else',
      comments: 2,
    });
    refreshed.thread = [
      ...comments,
      {
        id: 'new-comment',
        eventId: 'event-1',
        kind: 'comment',
        authorId: 'someone-else',
        authorName: 'Second reviewer',
        body: 'Another move and a reply',
        at: '2026-12-25T11:00:00Z',
      },
    ];
    probe.send.mockResolvedValue({ id: 'new-comment' });
    reload.mockImplementation(() => {
      current = refreshed;
      renderer?.update(
        <ThemeProvider>
          <EventScreen />
        </ThemeProvider>,
      );
    });
    const thread = probe.thread.at(-1);
    await act(async () => {
      thread?.onPost?.();
      await Promise.resolve();
    });
    expect(probe.send).toHaveBeenCalledOnce();
    await act(async () => {
      await Promise.resolve();
    });
    expect(reload).toHaveBeenCalledOnce();
    expect(probe.thread.at(-1)?.draft).toBe('');
    expect(probe.thread.at(-1)?.entries?.map((entry) => entry.id)).toEqual([
      'status',
      'new-comment',
      'comment',
    ]);
    expect(chooseState()).toContain('Action needed');
    expect(probe.rows.filter((row) => row.title === 'Assignee').at(-1)?.value).toBe('someone-else');
  });

  it('keeps a comment draft while a focus refresh replaces the published card', async () => {
    await show();
    await act(async () => {
      probe.thread.at(-1)?.onDraft?.('Unsent investigation');
    });
    const refreshed = card({ outcome: 'Another reviewer’s outcome', reviewStatus: 'done' });
    refreshed.thread = comments.slice(0, 1);
    current = refreshed;
    await act(async () => {
      renderer?.update(
        <ThemeProvider>
          <EventScreen />
        </ThemeProvider>,
      );
    });
    expect(probe.thread.at(-1)?.draft).toBe('Unsent investigation');
    expect(probe.fields.filter((field) => field.label === 'What came of it').at(-1)?.value).toBe(
      'Another reviewer’s outcome',
    );
    expect(probe.thread.at(-1)?.entries?.map((entry) => entry.id)).toEqual(['comment']);
    expect(chooseState()).toContain('Done');
  });

  it('aborts a deferred pre-write read instead of reverting an accepted review', async () => {
    probe.realCardRead = true;
    probe.fetch.mockResolvedValueOnce(current);
    await show();
    const stale = card({ reviewStatus: 'done', assigneeId: null, outcome: 'Stale read' });
    const accepted = card({
      reviewStatus: 'action_needed',
      assigneeId: 'u-self',
      outcome: 'Accepted outcome',
    });
    let oldAnswer: ((value: EventDetails) => void) | undefined;
    let newAnswer: ((value: EventDetails) => void) | undefined;
    probe.fetch
      .mockReturnValueOnce(new Promise((resolve) => (oldAnswer = resolve)))
      .mockReturnValueOnce(new Promise((resolve) => (newAnswer = resolve)));
    // This stands for the focus refetch: the real hook keeps old detail while its GET is out.
    await act(async () => {
      probe.refresh?.();
      await Promise.resolve();
    });
    await act(async () => {
      probe.thread.at(-1)?.onDraft?.('Keep while reviews change');
    });
    probe.send.mockResolvedValue(accepted);
    openState();
    await act(async () => {
      probe.ask.mock.calls.at(-1)?.[2](1);
      await Promise.resolve();
    });
    expect(sent()).toEqual({ status: 'action_needed' });
    expect(probe.fetch).toHaveBeenCalledTimes(3);
    expect((probe.fetch.mock.calls[1]![3] as { signal: AbortSignal }).signal.aborted).toBe(true);
    await act(async () => {
      oldAnswer?.(stale);
      await Promise.resolve();
    });
    expect(chooseState()).toContain('Action needed');
    expect(probe.thread.at(-1)?.draft).toBe('Keep while reviews change');
    await act(async () => {
      newAnswer?.(accepted);
      await Promise.resolve();
    });
    expect(probe.rows.filter((row) => row.title === 'Assignee').at(-1)?.value).toBe('Reviewer');
    expect(probe.rows.filter((row) => row.title === 'Outcome').at(-1)?.value).toBe(
      'Accepted outcome',
    );
  });

  it('lists every attached file and opens its real pending, photo and ready states', async () => {
    const pending = {
      ...media,
      id: 'arriving',
      fileName: 'arriving.mp4',
      status: 'pending',
    } as const;
    const photo = {
      ...media,
      id: 'photo-1',
      fileName: 'plate.jpg',
      kind: 'photo',
      contentType: 'image/jpeg',
      durationMs: 0,
    } as const;
    current.media = [media, pending, photo];
    await show();
    expect(
      ['one.mp4', 'arriving.mp4', 'plate.jpg'].map((name) =>
        probe.rows.some((row) => row.title === name),
      ),
    ).toEqual([true, true, true]);
    expect(rendered()).toContain('Attached media');
    expect(probe.clips.at(-1)).toMatchObject({
      mediaId: 'clip-1',
      kind: 'clip',
      status: 'ready',
      contentType: 'video/mp4',
    });
    const openPending = probe.rows.find((row) => row.title === 'arriving.mp4')?.onPress;
    const openPhoto = probe.rows.find((row) => row.title === 'plate.jpg')?.onPress;
    probe.rows.length = 0;
    await act(async () => {
      openPending?.();
    });
    expect(probe.clips.at(-1)).toMatchObject({ mediaId: 'arriving', status: 'pending' });
    expect(probe.rows.some((row) => row.title === 'Save or share file')).toBe(false);
    probe.rows.length = 0;
    await act(async () => {
      openPhoto?.();
    });
    expect(probe.clips.at(-1)).toMatchObject({
      mediaId: 'photo-1',
      kind: 'photo',
      status: 'ready',
      contentType: 'image/jpeg',
    });
    expect(probe.rows.some((row) => row.title === 'Save or share file')).toBe(true);
  });

  it('prepares one attached file with byte progress and only claims a system sheet handoff', async () => {
    let progress!: (received: number, total: number | null) => void;
    let handoff!: () => void;
    let finish!: (received: number) => void;
    probe.prepareFile.mockImplementation(
      (_base, _file, _signal, onProgress, onHandoff) =>
        new Promise<number>((resolve) => {
          progress = onProgress;
          handoff = onHandoff;
          finish = resolve;
        }),
    );
    await show();
    await act(async () => {
      probe.rows.find((row) => row.title === 'Save or share file')?.onPress?.();
      await Promise.resolve();
    });
    expect(probe.prepareFile).toHaveBeenCalledWith(
      'https://example.invalid',
      media,
      expect.any(AbortSignal),
      expect.any(Function),
      expect.any(Function),
    );
    expect(probe.prepareFile).toHaveBeenCalledOnce();
    act(() => progress(7, media.sizeBytes));
    expect(probe.rows.filter((row) => row.title === 'Cancel download').at(-1)).toMatchObject({
      value: '7 B',
      progress: 0.25,
    });
    act(() => handoff());
    expect(
      probe.rows.filter((row) => row.title === 'Save or share in the system sheet').at(-1)?.onPress,
    ).toBeUndefined();
    await act(async () => {
      finish(media.sizeBytes);
      await Promise.resolve();
    });
    expect(rendered()).toContain(
      'The whole 28 B file reached the system save/share sheet. The sheet does not tell Routly whether a copy was saved or shared.',
    );
  });

  it('shows a direct download 403 without losing the session or claiming a handoff', async () => {
    probe.prepareFile.mockRejectedValue(new ApiError(403, 'forbidden'));
    await show();
    await act(async () => {
      probe.rows.find((row) => row.title === 'Save or share file')?.onPress?.();
      await Promise.resolve();
    });
    expect(rendered()).toContain(
      'Your role does not allow this record. Nothing was saved or shared.',
    );
    expect(rendered()).not.toContain('reached the system save/share sheet');
    expect(probe.lost).not.toHaveBeenCalled();
  });

  it('keeps attachments readable without card or download writes but offers no write control', async () => {
    probe.canWrite = false;
    probe.canDownload = false;
    await show();
    expect(probe.rows.some((row) => row.title === 'one.mp4')).toBe(true);
    expect(probe.clips.at(-1)).toMatchObject({ mediaId: 'clip-1', status: 'ready' });
    expect(probe.rows.some((row) => row.title === 'Save or share file')).toBe(false);
    expect(rendered()).toContain('Downloading requires media.download.');
    expect(chooseState()).toBe('');
    expect(probe.thread.at(-1)?.canWrite).toBe(false);
    expect(probe.prepareFile).not.toHaveBeenCalled();
  });

  it('links unit, related event and ready clip using the local trip day', async () => {
    probe.zone = 'America/Los_Angeles';
    current = card();
    current.trip = {
      begin: '2026-12-25T07:30:00Z',
      end: '2026-12-25T08:00:00Z',
      purpose: 'business',
    };
    await show();
    probe.rows.find((row) => row.title === 'Van')?.onPress?.();
    expect(probe.push).toHaveBeenCalledWith({ pathname: '/unit/[id]', params: { id: 'u1' } });
    probe.rows.find((row) => row.title === 'Trip at this moment')?.onPress?.();
    expect(probe.push).toHaveBeenCalledWith({
      pathname: '/unit/[id]/track',
      params: { id: 'u1', day: '2026-12-24' },
    });
    probe.rows
      .filter((row) => row.title === 'Speed')
      .at(-1)
      ?.onPress?.();
    expect(probe.push).toHaveBeenCalledWith({ pathname: '/event/[id]', params: { id: 'event-2' } });
  });
});
