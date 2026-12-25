// A day-specific read must not put a successful prior key under the newly selected day's heading.
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useLoad, usePoll } from '@/api/hooks';

const requests = vi.hoisted(() => vi.fn());
const lost = vi.hoisted(() => vi.fn());
const focus = vi.hoisted(() => ({ current: (): (() => void) => () => {} }));
vi.mock('expo-router', () => ({
  useFocusEffect: (callback: () => () => void) => {
    focus.current = callback;
  },
}));
vi.mock('react-native', () => ({
  AppState: {
    currentState: 'active',
    addEventListener: () => ({ remove: vi.fn() }),
  },
}));
vi.mock('@/api/session', () => ({
  useSession: () => ({ base: 'https://example.invalid', lost }),
}));
vi.mock('@/api/client', () => ({ call: requests, ApiError: class extends Error {} }));

type Answer = { trips: Array<{ begin: string }> };
type Pending = { resolve: (answer: Answer) => void; reject: (reason: Error) => void };
const replies = new Map<string, Pending>();
let current: {
  data: unknown;
  error: string | null;
  pending: boolean;
  revision: number;
  generation: () => number;
  reload: () => void;
  cause?: unknown;
} | null = null;
let pollingRenders = 0;

function Harness({ day, reset }: { day: string; reset: boolean }) {
  const read = useLoad('/v1/vehicles/{id}/trips', {
    params: { id: 'unit-1' },
    query: { day },
    resetOnKeyChange: reset,
    trackLifecycle: true,
  });
  current = {
    data: read.data,
    error: read.error,
    pending: read.pending,
    revision: read.revision,
    generation: read.generation,
    reload: read.reload,
    cause: read.cause,
  };
  return null;
}

function PollingHarness({ day = '2026-03-29' }: { day?: string }) {
  const read = usePoll('/v1/vehicles/{id}/trips', {
    params: { id: 'unit-1' },
    query: { day },
    every: 1000,
  });
  current = { ...read };
  pollingRenders += 1;
  return null;
}

async function loadThenChange(reset: boolean) {
  let screen: ReactTestRenderer | undefined;
  await act(async () => {
    screen = create(<Harness day="2026-03-29" reset={reset} />);
  });
  const answer = { trips: [{ begin: '2026-03-28T22:45:00.000Z' }] };
  await act(async () => replies.get('2026-03-29')?.resolve(answer));
  expect(current?.data).toEqual(answer);
  expect(current?.revision).toBe(1);
  expect(current?.generation()).toBe(1);
  await act(async () => screen?.update(<Harness day="2026-03-28" reset={reset} />));
  expect(current?.generation()).toBe(2);
  return { screen: screen!, answer };
}

beforeEach(() => {
  requests.mockReset();
  requests.mockImplementation(
    (
      _base: string,
      _method: string,
      _path: string,
      options: { query: { day: string }; signal: AbortSignal },
    ) =>
      new Promise<Answer>((resolve, reject) => {
        replies.set(options.query.day, {
          resolve: (answer) => {
            if (!options.signal.aborted) resolve(answer);
          },
          reject: (reason) => {
            if (!options.signal.aborted) reject(reason);
          },
        });
        options.signal.addEventListener('abort', () => reject(new Error('Request aborted')));
      }),
  );
  replies.clear();
  current = null;
  pollingRenders = 0;
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});

describe('key-specific trip reads', () => {
  it('clears the successful prior day and shows the new request identity on failure', async () => {
    const { screen } = await loadThenChange(true);
    expect(current?.data).toBeNull();
    await act(async () => replies.get('2026-03-28')?.reject(new Error('Next day is offline')));
    expect(current).toMatchObject({ data: null, error: 'Next day is offline', pending: false });
    expect(requests.mock.calls.at(-1)?.[3]).toMatchObject({ query: { day: '2026-03-28' } });
    await act(async () => screen.unmount());
  });

  it('keeps a loaded day through focus and explicit refresh failures at the same key', async () => {
    const { screen, answer } = await loadThenChange(true);
    await act(async () => replies.get('2026-03-28')?.resolve({ trips: [] }));
    let blur: () => void;
    await act(async () => {
      blur = focus.current();
    });
    await act(async () => blur());
    await act(async () => {
      blur = focus.current();
    });
    await act(async () => replies.get('2026-03-28')?.reject(new Error('Focus refresh failed')));
    expect(current?.data).toEqual({ trips: [] });
    expect(current?.error).toBe('Focus refresh failed');
    await act(async () => current?.reload());
    await act(async () => replies.get('2026-03-28')?.reject(new Error('Reload failed')));
    expect(current?.data).toEqual({ trips: [] });
    expect(current?.error).toBe('Reload failed');
    expect(current?.revision).toBe(4);
    expect(current?.generation()).toBe(4);
    expect(answer).not.toEqual(current?.data);
    await act(async () => screen.unmount());
  });

  it('keeps A pending on a quick A to B to A return and ignores the late cancelled B answer', async () => {
    const { screen, answer } = await loadThenChange(true);
    expect(current?.data).toBeNull();
    await act(async () => screen.update(<Harness day="2026-03-29" reset />));
    expect(current).toMatchObject({ data: null, pending: true });
    await act(async () => replies.get('2026-03-29')?.resolve(answer));
    expect(current?.data).toEqual(answer);
    await act(async () => replies.get('2026-03-28')?.resolve({ trips: [{ begin: 'old' }] }));
    expect(current?.error).not.toBe('Request aborted');
    expect(current?.data).toEqual(answer);
    await act(async () => screen.unmount());
  });
});

describe('ordinary polling', () => {
  it('keeps clean real usePoll answers render-free and recovers poll failures', async () => {
    vi.useFakeTimers();
    let screen: ReactTestRenderer | undefined;
    try {
      await act(async () => {
        screen = create(<PollingHarness />);
      });
      const answer = { trips: [{ begin: '2026-03-28T22:45:00.000Z' }] };
      await act(async () => replies.get('2026-03-29')?.resolve(answer));
      expect(pollingRenders).toBe(2);
      await act(async () => {
        vi.advanceTimersByTime(1000);
      });
      await act(async () =>
        replies.get('2026-03-29')?.resolve({ trips: [{ begin: '2026-03-28T22:45:00.000Z' }] }),
      );
      expect({
        pollingRenders,
        calls: requests.mock.calls.length,
        generation: current?.generation(),
        revision: current?.revision,
        data: current?.data,
        pending: current?.pending,
        error: current?.error,
        cause: current?.cause,
      }).toEqual({
        pollingRenders: 2,
        calls: 2,
        generation: 0,
        revision: 0,
        data: { trips: [{ begin: '2026-03-28T22:45:00.000Z' }] },
        pending: false,
        error: null,
        cause: null,
      });
      await act(async () => {
        vi.advanceTimersByTime(1000);
      });
      await act(async () => replies.get('2026-03-29')?.resolve({ trips: [{ begin: 'changed' }] }));
      expect(pollingRenders).toBe(3);
      await act(async () => {
        vi.advanceTimersByTime(1000);
      });
      const refusal = new Error('Polling refused');
      await act(async () => replies.get('2026-03-29')?.reject(refusal));
      expect(current).toMatchObject({
        data: { trips: [{ begin: 'changed' }] },
        error: 'Polling refused',
        cause: refusal,
      });
      expect(pollingRenders).toBe(4);
      await act(async () => {
        vi.advanceTimersByTime(1000);
      });
      await act(async () => replies.get('2026-03-29')?.resolve({ trips: [{ begin: 'changed' }] }));
      expect(current).toMatchObject({
        data: { trips: [{ begin: 'changed' }] },
        error: null,
        cause: null,
      });
      expect(pollingRenders).toBe(5);
      await act(async () => screen?.unmount());
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('changed-key polling', () => {
  it('accepts an equal poll for a new key after cancelling its fresh read', async () => {
    vi.useFakeTimers();
    let screen: ReactTestRenderer | undefined;
    try {
      await act(async () => {
        screen = create(<PollingHarness day="first" />);
      });
      await act(async () => replies.get('first')?.resolve({ trips: [] }));
      expect(current).toMatchObject({ data: { trips: [] }, pending: false });
      await act(async () => screen?.update(<PollingHarness day="second" />));
      expect(current).toMatchObject({ data: { trips: [] }, pending: true });
      const cancelledFresh = requests.mock.calls.at(-1)?.[3].signal as AbortSignal;
      await act(async () => {
        vi.advanceTimersByTime(1000);
      });
      expect(cancelledFresh.aborted).toBe(true);
      await act(async () => replies.get('second')?.resolve({ trips: [] }));
      expect(current).toMatchObject({ data: { trips: [] }, pending: false });
      expect(pollingRenders).toBe(4);
      await act(async () => {
        vi.advanceTimersByTime(1000);
      });
      await act(async () => replies.get('second')?.resolve({ trips: [] }));
      expect(current).toMatchObject({ data: { trips: [] }, pending: false });
      expect(pollingRenders).toBe(4);
      await act(async () => screen?.unmount());
    } finally {
      vi.useRealTimers();
    }
  });
});
