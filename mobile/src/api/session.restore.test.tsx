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
const handoffCleanup = vi.hoisted(() => vi.fn());
vi.mock('../media/handoff', () => ({ clearHandoffFiles: handoffCleanup }));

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

it('does not let a cancelled restore clear a newer cookie', async () => {
  process.env.EXPO_PUBLIC_ROUTLY_URL = 'https://fleet.example.com';
  vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(Response.json({ id: 'person' })));
  store.set.mockResolvedValue(undefined);
  store.remove.mockResolvedValue(undefined);
  const firstInstall = Promise.withResolvers<string | null>();
  const installs: Array<Promise<string | null> | string | null> = [
    firstInstall.promise,
    'https://fleet.example.com',
  ];
  store.get.mockImplementation(async (key: string) => {
    if (key === 'routly.install') return installs.shift() ?? firstInstall.promise;
    if (key === 'routly.cookie') return 'session-secret';
    return null;
  });
  let mounted: ReactTestRenderer | undefined;
  try {
    act(() => {
      mounted = create(
        <SessionProvider>
          <Capture />
        </SessionProvider>,
      );
    });
    await act(async () => {
      held?.retry();
      await tick();
    });
    expect(held?.phase).toBe('in');
    expect(held?.headers).toEqual({ Cookie: 'fs_session=session-secret' });
    await act(async () => {
      firstInstall.resolve('https://fleet.example.com');
      await tick();
    });
    expect(held?.headers).toEqual({ Cookie: 'fs_session=session-secret' });
    expect(held?.phase).toBe('in');
  } finally {
    await act(async () => {
      mounted?.unmount();
    });
  }
});

it('never reasserts a legacy restored cookie after a newer session signs out', async () => {
  const disk = new Map([
    ['routly.install', 'https://fleet.example.com'],
    ['routly.cookie', 'legacy-secret'],
  ]);
  store.get.mockImplementation(async (key: string) => disk.get(key) ?? null);
  store.set.mockImplementation(async (key: string, value: string) => disk.set(key, value));
  store.remove.mockImplementation(async (key: string) => disk.delete(key));
  const fetched = vi.fn<typeof fetch>(async (_url, init) => {
    // Simulate a platform jar holding the legacy cookie: omit must prevent its reassertion.
    if (init?.credentials !== 'omit') {
      const headers = new Headers(init?.headers);
      headers.set('Cookie', 'fs_session=legacy-secret');
      throw new Error(`Native jar reasserted ${headers.get('Cookie')}`);
    }
    if (String(_url).endsWith('/v1/auth/sign-out')) {
      return Response.json({ error: 'revoked' }, { status: 401 });
    }
    if (String(_url).endsWith('/v1/auth/sign-in')) {
      return Response.json(
        {
          id: 'new-person',
          measurement: { speed: 'kmh', distance: 'km', volume: 'l', temperature: 'c' },
        },
        { headers: { 'Set-Cookie': 'fs_session=new-secret; HttpOnly; Secure' } },
      );
    }
    return Response.json({
      id: disk.get('routly.cookie') === 'new-secret' ? 'new-person' : 'old-person',
    });
  });
  vi.stubGlobal('fetch', fetched);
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
    expect(held).toMatchObject({ phase: 'in', me: { id: 'old-person' } });
    await act(async () => {
      await expect(
        held?.signIn('https://fleet.example.com', 'person@example.com', 'fixture-password'),
      ).resolves.toBe('in');
    });
    expect(held?.headers).toEqual({ Cookie: 'fs_session=new-secret' });
    await act(async () => {
      await held?.signOut();
    });
    expect(fetched).toHaveBeenCalled();
    for (const [, init] of fetched.mock.calls) expect(init?.credentials).toBe('omit');
    expect(disk.has('routly.cookie')).toBe(false);
    expect(held).toMatchObject({ phase: 'out', headers: {} });
  } finally {
    await act(async () => {
      mounted?.unmount();
    });
  }
});

it('does not let a failed original boot clear a newer sign-in', async () => {
  process.env.EXPO_PUBLIC_ROUTLY_URL = 'https://fleet.example.com';
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>().mockResolvedValue(
      Response.json(
        {
          id: 'person',
          measurement: { speed: 'kmh', distance: 'km', volume: 'l', temperature: 'c' },
        },
        { headers: { 'Set-Cookie': 'fs_session=fixture-cookie; HttpOnly; Secure' } },
      ),
    ),
  );
  const delayed = Promise.withResolvers<string | null>();
  store.get.mockImplementation((key: string) => {
    if (key === 'routly.install') return delayed.promise;
    return Promise.resolve(null);
  });
  store.set.mockResolvedValue(undefined);
  store.remove.mockResolvedValue(undefined);
  let mounted: ReactTestRenderer | undefined;
  try {
    act(() => {
      mounted = create(
        <SessionProvider>
          <Capture />
        </SessionProvider>,
      );
    });
    await act(async () => {
      // The original effect has photographed its generation and awaited the blocked marker.
      await held?.signIn('https://fleet.example.com', 'person@example.com', 'fixture-password');
      // There is no render, effect cleanup or replacement callback between these two events.
      delayed.reject(new Error('Fixture locked store'));
      await tick();
    });
    expect(held?.phase).toBe('in');
    expect(held?.me?.id).toBe('person');
    expect(held?.headers).toEqual({ Cookie: 'fs_session=fixture-cookie' });
    expect(held?.trouble).toBeNull();
  } finally {
    await act(async () => {
      mounted?.unmount();
    });
  }
});

it('recovers an unreadable accepted marker credential-free before another sign-in', async () => {
  process.env.EXPO_PUBLIC_ROUTLY_URL = 'https://fleet.example.com';
  const fetched = vi.fn<typeof fetch>();
  vi.stubGlobal('fetch', fetched);
  const disk = new Map<string, string>([
    ['routly.cookie', 'deleted-secret'],
    [
      'routly.deletion',
      JSON.stringify({
        base: 'https://fleet.example.com',
        cookie: 'deleted-secret',
        owner: 'deleted-person',
        deleted: true,
      }),
    ],
  ]);
  let locked = true;
  store.get.mockImplementation(async (key: string) => {
    if (key === 'routly.deletion' && locked) throw new Error('Fixture locked store');
    return disk.get(key) ?? null;
  });
  store.set.mockImplementation(async (key: string, value: string) => disk.set(key, value));
  store.remove.mockImplementation(async (key: string) => disk.delete(key));
  let mounted: ReactTestRenderer | undefined;
  try {
    await act(async () => {
      mounted = create(
        <SessionProvider>
          <Capture />
        </SessionProvider>,
      );
    });
    await act(async () => {
      await vi.waitFor(() =>
        expect(held).toMatchObject({
          phase: 'out',
          trouble: 'Fixture locked store',
          cleanupPending: true,
        }),
      );
      await expect(
        held?.signIn('https://fleet.example.com', 'person@example.com', 'fixture-password'),
      ).rejects.toThrow('Fixture locked store');
    });
    expect(fetched).not.toHaveBeenCalled();
    await act(async () => {
      await expect(held?.retryDeletion()).rejects.toThrow('Fixture locked store');
    });
    expect(held?.cleanupPending).toBe(true);
    expect(held?.phase).toBe('out');
    expect(fetched).not.toHaveBeenCalled();

    locked = false;
    await act(async () => {
      await held?.retryDeletion();
    });
    expect(disk.has('routly.cookie')).toBe(false);
    expect(disk.has('routly.deletion')).toBe(false);
    expect(handoffCleanup).toHaveBeenCalledOnce();
    expect(held).toMatchObject({ phase: 'out', cleanupPending: false, trouble: null });
    expect(fetched).not.toHaveBeenCalled();

    // Only a fresh authenticated identity may follow the completed credential-free recovery.
    fetched.mockResolvedValueOnce(
      Response.json(
        {
          id: 'new-person',
          measurement: { speed: 'kmh', distance: 'km', volume: 'l', temperature: 'c' },
        },
        { headers: { 'Set-Cookie': 'fs_session=new-secret; HttpOnly; Secure' } },
      ),
    );
    await act(async () => {
      await expect(
        held?.signIn('https://fleet.example.com', 'person@example.com', 'fixture-password'),
      ).resolves.toBe('in');
    });
    expect(disk.get('routly.cookie')).toBe('new-secret');
    expect(held?.headers).toEqual({ Cookie: 'fs_session=new-secret' });
  } finally {
    await act(async () => {
      mounted?.unmount();
    });
  }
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
    if (key === 'routly.signout' || key === 'routly.deletion') return null;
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
    expect(held?.phase).toBe('out');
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
