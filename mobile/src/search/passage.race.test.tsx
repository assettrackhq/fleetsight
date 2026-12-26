// The passage screen holds its question's answer; the shared loader cancels superseded reads.

import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLoad } from '@/api/hooks';

vi.hoisted(() => Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }));
const requests = vi.hoisted(() => vi.fn());
const lost = vi.hoisted(() => vi.fn());
const focus = vi.hoisted(() => ({
  leave: undefined as undefined | (() => void),
  begin: undefined as undefined | (() => () => void),
}));
vi.mock('expo-router', () => ({
  useFocusEffect: (effect: () => () => void) => {
    focus.begin = effect;
    React.useEffect(effect, [effect]);
  },
  router: { setParams: vi.fn() },
}));
vi.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: () => ({ remove: vi.fn() }) },
}));
vi.mock('@/api/session', () => ({
  useSession: () => ({ base: 'https://fleet.example.com', lost }),
}));
vi.mock('@/api/client', () => ({
  call: requests,
  ApiError: class ApiError extends Error {},
}));

import { DEFAULT_DRAFT, makeQuestion } from './passage';

type Query = Record<string, string | number>;
type Pending = {
  query: Query;
  signal: AbortSignal;
  resolve: (value: { passes: unknown[] }) => void;
  reject: (reason: unknown) => void;
};
const pending: Pending[] = [];
let current: ReturnType<typeof useLoad<'/v1/passes'>>;
let screen: ReactTestRenderer | undefined;

/** The same key and reset choice as usePassage, without a second, unrelated fleet read. */
function Harness({ day, accepted = false }: { day: string; accepted?: boolean }) {
  const query = makeQuestion(
    { ...DEFAULT_DRAFT, coordinates: '36.72016, -4.42034', day },
    { isTown: false, lat: null, lon: null },
    ['fixture-1'],
    'Europe/Berlin',
  );
  if (typeof query === 'string') throw new Error(query);
  current = useLoad('/v1/passes', {
    query,
    resetOnKeyChange: true,
    trackLifecycle: true,
    skip: accepted,
  });
  return null;
}

const update = async (day: string, accepted = false) => {
  await act(async () => screen?.update(<Harness day={day} accepted={accepted} />));
};

beforeEach(() => {
  pending.length = 0;
  requests.mockReset().mockImplementation(
    (
      _base: string,
      _method: string,
      _path: string,
      options: { query: Query; signal: AbortSignal },
    ) =>
      new Promise<{ passes: unknown[] }>((resolve, reject) => {
        pending.push({ query: options.query, signal: options.signal, resolve, reject });
      }),
  );
});
afterEach(async () => {
  await act(async () => screen?.unmount());
  screen = undefined;
});

describe('passage response lifecycle', () => {
  it('makes one current request, discards its previous answer and suppresses a late response', async () => {
    await act(async () => {
      screen = create(<Harness day="2026-01-01" />);
    });
    expect(pending).toHaveLength(1);
    expect(pending[0]?.query).toEqual({
      lat: 36.72016,
      lon: -4.42034,
      radiusM: Number(DEFAULT_DRAFT.radius),
      units: 'fixture-1',
      from: '2026-01-01T05:30:00.000Z',
      to: '2026-01-01T06:30:00.000Z',
    });
    pending[0]?.resolve({ passes: [{ vehicleId: 'fixture-1' }] });
    await act(async () => {});
    expect(current.data?.passes).toEqual([{ vehicleId: 'fixture-1' }]);

    await update('2026-01-02');
    expect(pending).toHaveLength(2);
    expect(pending[0]?.signal.aborted).toBe(true);
    expect(current.pending).toBe(true);
    expect(current.data).toBeNull();
    pending[0]?.resolve({ passes: [{ vehicleId: 'stale' }] });
    await act(async () => {});
    expect(current.data).toBeNull();
    expect(requests).toHaveBeenCalledTimes(2);
    pending[1]?.resolve({ passes: [{ vehicleId: 'current' }] });
    await act(async () => {});
    expect(current.data?.passes).toEqual([{ vehicleId: 'current' }]);
    expect(current.pending).toBe(false);
  });

  it('does not let an older abort error stall or fail the current request', async () => {
    await act(async () => {
      screen = create(<Harness day="2026-01-01" />);
    });
    await update('2026-01-02');
    pending[0]?.reject(new DOMException('Aborted', 'AbortError'));
    await act(async () => {});
    expect(current.pending).toBe(true);
    expect(current.error).toBeNull();
    pending[1]?.resolve({ passes: [] });
    await act(async () => {});
    expect(current.pending).toBe(false);
    expect(current.error).toBeNull();
    expect(current.data?.passes).toEqual([]);
  });
  it('does not read again on focus after accepting a passage answer', async () => {
    await act(async () => {
      screen = create(<Harness day="2026-01-01" />);
    });
    pending[0]?.resolve({ passes: [{ vehicleId: 'held' }] });
    await act(async () => {});
    await update('2026-01-01', true);
    await act(async () => {
      focus.begin?.();
    });
    expect(requests).toHaveBeenCalledTimes(1);
    expect(current.data?.passes).toEqual([{ vehicleId: 'held' }]);
  });
});
