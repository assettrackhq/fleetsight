// A day-specific read must not put a successful prior key under the newly selected day's heading.
import { useEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useLoad } from '@/api/hooks';

const requests = vi.hoisted(() => vi.fn());
const lost = vi.hoisted(() => vi.fn());
vi.mock('expo-router', () => ({
  useFocusEffect: (callback: () => () => void) => {
    useEffect(callback, [callback]);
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
let current: { data: unknown; error: string | null; pending: boolean } | null = null;

function Harness({ day, reset }: { day: string; reset: boolean }) {
  const read = useLoad('/v1/vehicles/{id}/trips', {
    params: { id: 'unit-1' },
    query: { day },
    resetOnKeyChange: reset,
  });
  current = { data: read.data, error: read.error, pending: read.pending };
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
  await act(async () => screen?.update(<Harness day="2026-03-28" reset={reset} />));
  return { screen: screen!, answer };
}

beforeEach(() => {
  requests.mockReset();
  requests.mockImplementation(
    (_base: string, _method: string, _path: string, options: { query: { day: string } }) =>
      new Promise<Answer>((resolve, reject) => replies.set(options.query.day, { resolve, reject })),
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

  it('keeps the previous answer for ordinary reads without the explicit reset', async () => {
    const { screen, answer } = await loadThenChange(false);
    expect(current?.data).toEqual(answer);
    await act(async () => replies.get('2026-03-28')?.reject(new Error('Next day is offline')));
    expect(current?.data).toEqual(answer);
    await act(async () => screen.unmount());
  });
});
