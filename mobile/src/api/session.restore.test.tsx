import { act } from 'react';
import { create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, expect, it, vi } from 'vitest';
import { type Session, SessionProvider, useSession } from './session';

vi.hoisted(() => Object.assign(globalThis, { __DEV__: false, IS_REACT_ACT_ENVIRONMENT: true }));
const store = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn(), remove: vi.fn() }));
vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED: 'when-unlocked',
  getItemAsync: store.get,
  setItemAsync: store.set,
  deleteItemAsync: store.remove,
}));
vi.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: () => ({ remove: vi.fn() }) },
}));

let held: Session | null = null;
const Capture = () => {
  held = useSession();
  return null;
};
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  delete process.env.EXPO_PUBLIC_ROUTLY_URL;
});

it('keeps a failed session read visible and retries it before asking the install', async () => {
  process.env.EXPO_PUBLIC_ROUTLY_URL = 'https://fleet.example.com';
  const fetched = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ id: 'person' }));
  vi.stubGlobal('fetch', fetched);
  store.set.mockResolvedValue(undefined);
  store.remove.mockResolvedValue(undefined);
  let unreadable = true;
  store.get.mockImplementation(async (key: string) => {
    if (key === 'routly.install') return 'https://fleet.example.com';
    if (key === 'routly.cookie' && unreadable) {
      unreadable = false;
      throw new Error('Keychain read failed');
    }
    return 'session-secret';
  });
  let mounted: ReactTestRenderer | undefined;
  try {
    await act(async () => {
      mounted = create(
        <SessionProvider>
          <Capture />
        </SessionProvider>,
      );
      await tick();
    });
    expect(held?.phase).toBe('starting');
    expect(held?.trouble).toContain('Keychain read failed');
    expect(held?.headers).toEqual({});
    expect(fetched).not.toHaveBeenCalled();

    await act(async () => {
      held?.retry();
      await tick();
    });
    expect(held?.phase).toBe('in');
    expect(held?.trouble).toBeNull();
    expect(held?.headers).toEqual({ Cookie: 'fs_session=session-secret' });
    expect(fetched).toHaveBeenCalledOnce();
  } finally {
    await act(async () => {
      mounted?.unmount();
    });
  }
});
