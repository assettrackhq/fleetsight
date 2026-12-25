// A day-specific read must not put a successful prior key under the newly selected day's heading.
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useLoad } from '@/api/hooks';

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
} | null = null;

function Harness({ day, reset }: { day: string; reset: boolean }) {
  const read = useLoad('/v1/vehicles/{id}/trips', {
    params: { id: 'unit-1' },
    query: { day },
    resetOnKeyChange: reset,
  });
  current = {
    data: read.data,
    error: read.error,
    pending: read.pending,
    revision: read.revision,
    generation: read.generation,
    reload: read.reload,
  };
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
