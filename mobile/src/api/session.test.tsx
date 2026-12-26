import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LIMITS } from '@/config/limits';
import { call, holdCookie } from './client';
import { closeSession, type Session, SessionProvider, useSession } from './session';

vi.hoisted(() => Object.assign(globalThis, { __DEV__: false }));
const store = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn(), remove: vi.fn() }));
vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED: 'when-unlocked',
  getItemAsync: store.get,
  setItemAsync: store.set,
  deleteItemAsync: store.remove,
}));
vi.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: vi.fn() },
}));
const cookieMirror = vi.hoisted(() => vi.fn());
vi.mock('./client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./client')>();
  return {
    ...actual,
    holdCookie: (cookie: string | null) => {
      cookieMirror(cookie);
      actual.holdCookie(cookie);
    },
  };
});

const handoffCleanup = vi.hoisted(() => vi.fn());
vi.mock('../media/handoff', () => ({ clearHandoffFiles: handoffCleanup }));

const BASE = 'https://fleet.example.com';
const NEXT = 'https://next.example.com';
const fetched = vi.fn<typeof fetch>();

const memoryStore = () => {
  const disk = new Map<string, string>();
  store.get.mockImplementation(async (key: string) => disk.get(key) ?? null);
  store.set.mockImplementation(async (key: string, value: string) => {
    disk.set(key, value);
  });
  store.remove.mockImplementation(async (key: string) => {
    disk.delete(key);
  });
  return disk;
};

const signedIn = (person: string, cookie: string) =>
  Response.json(
    { id: person, measurement: { speed: 'kmh', distance: 'km', volume: 'l', temperature: 'c' } },
    { headers: { 'Set-Cookie': `fs_session=${cookie}; HttpOnly; Secure` } },
  );

// Let the queued operation finish its network/body microtasks before releasing an older write.
const settledTurn = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
let held: Session | null = null;
const Capture = () => {
  held = useSession();
  return null;
};
const session = (): Session => {
  held = null;
  renderToStaticMarkup(
    <SessionProvider>
      <Capture />
    </SessionProvider>,
  );
  return held as unknown as Session;
};

beforeEach(() => {
  vi.stubGlobal('fetch', fetched);
  store.get.mockResolvedValue(null);
  store.set.mockResolvedValue(undefined);
  store.remove.mockResolvedValue(undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  fetched.mockReset();
  holdCookie(null);
});

describe('native session transport', () => {
  it('keeps the email/code flow and stores only the cookie under WHEN_UNLOCKED', async () => {
    fetched.mockResolvedValueOnce(Response.json({ twoFactor: true }));
    const held = session();
    await expect(held.signIn(BASE, 'person@example.com', 'secret')).resolves.toBe('code');
    expect(store.set).not.toHaveBeenCalled();

    fetched
      .mockResolvedValueOnce(
        Response.json(
          {
            id: 'person',
            measurement: { speed: 'kmh', distance: 'km', volume: 'l', temperature: 'c' },
          },
          { headers: { 'Set-Cookie': 'fs_session=session-secret; HttpOnly; Secure' } },
        ),
      )
      .mockResolvedValueOnce(Response.json({ id: 'person' }));
    await held.signIn(`${BASE}/`, 'person@example.com', 'secret', '123456');
    expect(cookieMirror).toHaveBeenCalledWith('fs_session=session-secret');
    expect(store.set).toHaveBeenCalledWith('routly.cookie', 'session-secret', {
      keychainAccessible: 'when-unlocked',
    });
    expect(store.set).toHaveBeenCalledWith('routly.install', BASE);
    expect(fetched.mock.calls[1]?.[1]).toMatchObject({
      method: 'POST',
      credentials: 'omit',
      body: JSON.stringify({ email: 'person@example.com', password: 'secret', code: '123456' }),
    });

    await call(BASE, 'get', '/v1/auth/me');
    expect(fetched.mock.calls[2]?.[1]?.headers).toMatchObject({
      Cookie: 'fs_session=session-secret',
    });
  });

  it('rejects sign-in when the cookie could not be saved securely', async () => {
    fetched.mockResolvedValueOnce(signedIn('person', 'session-secret'));
    store.set.mockImplementation(async (key: string) => {
      if (key === 'routly.cookie') throw new Error('Keychain write failed');
    });
    const held = session();
    await expect(held.signIn(BASE, 'person@example.com', 'secret')).rejects.toThrow(
      'Keychain write failed',
    );
    expect(cookieMirror).not.toHaveBeenCalledWith('fs_session=session-secret');
  });

  it('refuses non-TLS installs before sending a password', async () => {
    await expect(session().signIn('http://fleet.example.com', 'a@b.co', 'secret')).rejects.toThrow(
      'must start with https://',
    );
    expect(fetched).not.toHaveBeenCalled();
  });

  it('treats a 401 sign-out as already gone rather than retaining a failed write', async () => {
    const disk = memoryStore();
    fetched.mockResolvedValue(Response.json({ error: 'gone' }, { status: 401 }));
    const forget = vi.fn().mockResolvedValue(undefined);
    await closeSession(BASE, 'session-secret', forget);
    await vi.waitFor(() => expect(store.remove).toHaveBeenCalledWith('routly.signout'));
    expect(disk.has('routly.signout')).toBe(false);
    expect(forget).toHaveBeenCalledOnce();
  });

  it('cancels pending sign-in completion after its headers have arrived', async () => {
    const body = Promise.withResolvers<unknown>();
    const waiting = Promise.withResolvers<void>();
    const answer = Response.json(
      {
        id: 'old-person',
        measurement: { speed: 'kmh', distance: 'km', volume: 'l', temperature: 'c' },
      },
      { headers: { 'Set-Cookie': 'fs_session=never-stored; HttpOnly; Secure' } },
    );
    vi.spyOn(answer, 'json').mockImplementation(() => {
      waiting.resolve();
      return body.promise;
    });
    fetched.mockResolvedValueOnce(answer).mockResolvedValueOnce(Response.json({ ok: true }));
    const held = session();
    const login = held.signIn(BASE, 'person@example.com', 'secret', '123456');
    await waiting.promise;
    const exited = held.signOut();
    body.resolve({ id: 'old-person', measurement: {} });
    await expect(login).resolves.toBe('code');
    await expect(exited).resolves.toBeUndefined();
    expect(store.set).not.toHaveBeenCalledWith('routly.install', BASE);
    expect(store.set).not.toHaveBeenCalledWith(
      'routly.cookie',
      expect.anything(),
      expect.anything(),
    );
    expect(cookieMirror).toHaveBeenLastCalledWith(null);
  });

  it('invalidates a successful sign-in before its install write finishes', async () => {
    const writing = Promise.withResolvers<void>();
    const waiting = Promise.withResolvers<void>();
    store.set.mockImplementation((key: string) => {
      if (key !== 'routly.install') return Promise.resolve();
      waiting.resolve();
      return writing.promise;
    });
    fetched
      .mockResolvedValueOnce(
        Response.json(
          {
            id: 'old-person',
            measurement: { speed: 'kmh', distance: 'km', volume: 'l', temperature: 'c' },
          },
          { headers: { 'Set-Cookie': 'fs_session=never-stored; HttpOnly; Secure' } },
        ),
      )
      .mockResolvedValueOnce(Response.json({ ok: true }));
    const held = session();
    const login = held.signIn(BASE, 'person@example.com', 'secret', '123456');
    await waiting.promise;
    const exited = held.signOut();
    expect(cookieMirror).toHaveBeenLastCalledWith(null);
    writing.resolve();
    await expect(login).resolves.toBe('code');
    await expect(exited).resolves.toBeUndefined();
    expect(store.set).not.toHaveBeenCalledWith(
      'routly.cookie',
      expect.anything(),
      expect.anything(),
    );
  });

  it('keeps a newer code step when an older sign-in finishes', async () => {
    const body = Promise.withResolvers<unknown>();
    const waiting = Promise.withResolvers<void>();
    const old = Response.json({ id: 'old-person' });
    vi.spyOn(old, 'json').mockImplementation(() => {
      waiting.resolve();
      return body.promise;
    });
    fetched.mockResolvedValueOnce(old).mockResolvedValueOnce(Response.json({ twoFactor: true }));
    const held = session();
    const older = held.signIn(BASE, 'old@example.com', 'secret');
    await waiting.promise;
    await expect(held.signIn(BASE, 'new@example.com', 'secret')).resolves.toBe('code');
    expect(fetched).toHaveBeenCalledTimes(2);
    body.resolve({ id: 'old-person' });
    await expect(older).resolves.toBe('code');
    expect(store.set).not.toHaveBeenCalled();
    expect(cookieMirror).not.toHaveBeenCalledWith(expect.stringMatching('fs_session='));
  });

  it('cancels old requests immediately but lets the one revocation write finish', async () => {
    const revocation = Promise.withResolvers<Response>();
    fetched.mockImplementation((url, init) => {
      if (String(url).endsWith('/v1/auth/sign-out')) return revocation.promise;
      return new Promise((_, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      });
    });
    const old = call(BASE, 'get', '/v1/auth/me', { cookie: 'fs_session=session-secret' });
    const forget = vi.fn().mockResolvedValue(undefined);
    const exited = closeSession(BASE, 'session-secret', forget);
    await expect(old).rejects.toMatchObject({ cancelled: true });
    expect(fetched.mock.calls[1]?.[1]?.signal?.aborted).toBe(false);
    revocation.resolve(Response.json({ ok: true }));
    await expect(exited).resolves.toBeUndefined();
    expect(fetched).toHaveBeenCalledTimes(2);
    expect(forget).toHaveBeenCalledOnce();
  });

  it('deletes a persisted provider cookie when sign-out closes', async () => {
    const disk = memoryStore();
    fetched.mockResolvedValueOnce(signedIn('person', 'stored-secret'));
    const held = session();
    await expect(held.signIn(BASE, 'person@example.com', 'secret', '123456')).resolves.toBe('in');
    expect(disk.get('routly.cookie')).toBe('stored-secret');
    expect(cookieMirror).toHaveBeenLastCalledWith('fs_session=stored-secret');

    await held.signOut();
    expect(disk.has('routly.cookie')).toBe(false);
    expect(cookieMirror).toHaveBeenLastCalledWith(null);
  });

  it.each(['routly.install', 'routly.cookie'])(
    'keeps a newer persisted pair when an older %s write finishes late',
    async (lateKey) => {
      const disk = memoryStore();
      const writing = Promise.withResolvers<void>();
      const started = Promise.withResolvers<void>();
      const ordinary = store.set.getMockImplementation()!;
      store.set.mockImplementation(async (key: string, value: string, options: unknown) => {
        if (key === lateKey && value === (lateKey === 'routly.install' ? BASE : 'old-secret')) {
          started.resolve();
          await writing.promise;
        }
        return ordinary(key, value, options);
      });
      fetched
        .mockResolvedValueOnce(signedIn('old-person', 'old-secret'))
        .mockResolvedValueOnce(signedIn('new-person', 'new-secret'));
      const held = session();
      const older = held.signIn(BASE, 'old@example.com', 'secret', '123456');
      await started.promise;
      const newer = held.signIn(NEXT, 'new@example.com', 'secret', '654321');
      await settledTurn();

      writing.resolve();
      await expect(older).resolves.toBe('code');
      await expect(newer).resolves.toBe('in');
      expect(disk.get('routly.install')).toBe(NEXT);
      expect(disk.get('routly.cookie')).toBe('new-secret');
      expect(cookieMirror).toHaveBeenLastCalledWith('fs_session=new-secret');
    },
  );

  it.each([
    {
      outcome: 'rejects with 401',
      answer: async () => Response.json({ error: 'denied' }, { status: 401 }),
      failureStatus: 401,
    },
    {
      outcome: 'loses the network',
      answer: () => Promise.reject(new Error('offline')),
      failureStatus: 0,
    },
    {
      outcome: 'requires a second factor',
      answer: async () => Response.json({ twoFactor: true }),
      failureStatus: null,
    },
  ])(
    'removes an obsolete cookie write when the newer sign-in $outcome',
    async ({ answer, failureStatus }) => {
      const disk = memoryStore();
      const writing = Promise.withResolvers<void>();
      const started = Promise.withResolvers<void>();
      const ordinary = store.set.getMockImplementation()!;
      store.set.mockImplementation(async (key: string, value: string, options: unknown) => {
        if (key === 'routly.cookie') {
          started.resolve();
          await writing.promise;
        }
        return ordinary(key, value, options);
      });
      fetched
        .mockResolvedValueOnce(signedIn('old-person', 'old-secret'))
        .mockImplementationOnce(answer);
      const held = session();
      const older = held.signIn(BASE, 'old@example.com', 'secret', '123456');
      await started.promise;
      const newer = held.signIn(NEXT, 'new@example.com', 'secret').then(
        (result) => ({ result }),
        (reason) => ({ reason }),
      );
      await settledTurn();

      writing.resolve();
      await expect(older).resolves.toBe('code');
      if (failureStatus === null) await expect(newer).resolves.toEqual({ result: 'code' });
      else await expect(newer).resolves.toMatchObject({ reason: { status: failureStatus } });
      expect(disk.get('routly.install')).toBe(BASE);
      expect(disk.has('routly.cookie')).toBe(false);
      expect(cookieMirror).not.toHaveBeenCalledWith(expect.stringMatching('fs_session='));
    },
  );

  it('keeps storage signed out when old cookie and removal writes finish late', async () => {
    const disk = memoryStore();
    const writing = Promise.withResolvers<void>();
    const removing = Promise.withResolvers<void>();
    const started = Promise.withResolvers<void>();
    const deletion = Promise.withResolvers<void>();
    const ordinary = store.set.getMockImplementation()!;
    store.set.mockImplementation(async (key: string, value: string, options: unknown) => {
      if (key === 'routly.cookie') {
        started.resolve();
        await writing.promise;
      }
      return ordinary(key, value, options);
    });
    store.remove.mockImplementation(async () => {
      deletion.resolve();
      await removing.promise;
      disk.delete('routly.cookie');
    });
    fetched.mockResolvedValueOnce(signedIn('old-person', 'old-secret'));
    const held = session();
    const older = held.signIn(BASE, 'old@example.com', 'secret', '123456');
    await started.promise;
    const exited = held.signOut();
    await settledTurn();
    expect(cookieMirror).toHaveBeenLastCalledWith(null);

    writing.resolve();
    await deletion.promise;
    removing.resolve();
    await expect(older).resolves.toBe('code');
    await expect(exited).resolves.toBeUndefined();
    expect(disk.get('routly.install')).toBe(BASE);
    expect(disk.has('routly.cookie')).toBe(false);
    expect(cookieMirror).toHaveBeenLastCalledWith(null);
  });

  it('keeps a newer persisted pair when an older deletion was already pending', async () => {
    const disk = memoryStore();
    disk.set('routly.install', BASE);
    disk.set('routly.cookie', 'old-secret');
    const removing = Promise.withResolvers<void>();
    const deletion = Promise.withResolvers<void>();
    store.remove.mockImplementation(async () => {
      deletion.resolve();
      await removing.promise;
      disk.delete('routly.cookie');
    });
    fetched.mockResolvedValueOnce(signedIn('new-person', 'new-secret'));
    const held = session();
    const exited = held.signOut();
    await deletion.promise;
    expect(cookieMirror).toHaveBeenLastCalledWith(null);

    const newer = held.signIn(NEXT, 'new@example.com', 'secret', '654321');
    await settledTurn();
    removing.resolve();
    await expect(exited).resolves.toBeUndefined();
    await expect(newer).resolves.toBe('in');
    expect(disk.get('routly.install')).toBe(NEXT);
    expect(disk.get('routly.cookie')).toBe('new-secret');
    expect(cookieMirror).toHaveBeenLastCalledWith('fs_session=new-secret');
  });

  it('sends sign-out once and securely keeps a failed revocation pending', async () => {
    fetched.mockResolvedValue(Response.json({ error: 'unavailable' }, { status: 503 }));
    const forget = vi.fn().mockResolvedValue(undefined);
    await closeSession(BASE, 'session-secret', forget);
    expect(fetched).toHaveBeenCalledOnce();
    expect(fetched.mock.calls[0]?.[0]).toBe(`${BASE}/v1/auth/sign-out`);
    expect(fetched.mock.calls[0]?.[1]).toMatchObject({
      method: 'POST',
      credentials: 'omit',
      headers: { Cookie: 'fs_session=session-secret' },
    });
    expect(store.set).toHaveBeenCalledWith(
      'routly.signout',
      JSON.stringify({ base: BASE, cookie: 'session-secret' }),
      { keychainAccessible: 'when-unlocked' },
    );
    expect(forget).toHaveBeenCalledOnce();
  });
});

describe('account deletion', () => {
  const open = async () => {
    fetched.mockResolvedValueOnce(
      Response.json(
        {
          id: 'person',
          twoFactor: true,
          measurement: { speed: 'kmh', distance: 'km', volume: 'l', temperature: 'c' },
        },
        { headers: { 'Set-Cookie': 'fs_session=fixture-cookie; HttpOnly; Secure' } },
      ),
    );
    const held = session();
    await held.signIn(BASE, 'fixture@example.test', 'fixture-password');
    vi.clearAllMocks();
    return held;
  };

  it.each([401, 409])(
    'refusal %i preserves the account, stored cookie and session',
    async (status) => {
      const held = await open();
      fetched.mockResolvedValueOnce(Response.json({ error: 'Wrong credential' }, { status }));
      await expect(
        held.deleteAccount({ password: 'fixture-password', code: '123456' }),
      ).rejects.toMatchObject({ status });
      expect(store.remove).not.toHaveBeenCalled();
      expect(handoffCleanup).not.toHaveBeenCalled();
      expect(cookieMirror).not.toHaveBeenCalledWith(null);
    },
  );

  it('prefixes the stored raw cookie only on DELETE transport', async () => {
    const disk = memoryStore();
    const held = await open();
    expect(disk.get('routly.cookie')).toBe('fixture-cookie');
    handoffCleanup.mockImplementationOnce(() => {
      throw new Error('fixture cleanup');
    });
    fetched.mockResolvedValueOnce(Response.json({ ok: true }));
    await expect(
      held.deleteAccount({ password: 'fixture-password', code: '123456' }),
    ).rejects.toThrow('fixture cleanup');
    expect(fetched.mock.calls[0]?.[1]).toMatchObject({
      method: 'DELETE',
      credentials: 'omit',
      headers: { Cookie: 'fs_session=fixture-cookie' },
    });
    expect(JSON.parse(disk.get('routly.deletion') ?? '')).toMatchObject({
      base: BASE,
      cookie: 'fixture-cookie',
      owner: 'person',
    });
  });

  it('only 200 durably accepts and clears both credential keys and files before ending', async () => {
    const held = await open();
    const disk = memoryStore();
    fetched.mockResolvedValueOnce(Response.json({ ok: true }));
    await held.deleteAccount({ password: 'fixture-password', code: '123456' });
    expect(fetched.mock.calls[0]?.[1]?.body).toBe(
      JSON.stringify({ password: 'fixture-password', code: '123456' }),
    );
    expect(store.remove).toHaveBeenCalledWith('routly.deletion');
    expect(store.remove).toHaveBeenCalledWith('routly.cookie');
    expect(handoffCleanup).toHaveBeenCalledTimes(1);
    expect(disk.has('routly.cookie')).toBe(false);
    expect(disk.has('routly.deletion')).toBe(false);
    expect(cookieMirror).toHaveBeenLastCalledWith(null);
  });

  it('finishes an accepted late 200 despite competing session expiry', async () => {
    const held = await open();
    const disk = memoryStore();
    let resolve!: (response: Response) => void;
    fetched.mockReturnValueOnce(
      new Promise((accept) => {
        resolve = accept;
      }),
    );
    fetched.mockResolvedValueOnce(new Response('{}', { status: 401 }));
    const removed = held.deleteAccount({ password: 'fixture-password', code: '123456' });
    await vi.waitFor(() => expect(fetched).toHaveBeenCalledOnce());
    const request = fetched.mock.calls[0]?.[1];
    expect(request?.headers).toMatchObject({ Cookie: 'fs_session=fixture-cookie' });
    expect(request?.signal?.aborted).toBe(false);
    const expired = call(BASE, 'get', '/v1/auth/me').catch(async (reason: unknown) => {
      if (reason instanceof Error) await held.signOut();
    });
    await vi.waitFor(() => expect(fetched).toHaveBeenCalledTimes(2));
    resolve(Response.json({ ok: true }));
    await removed;
    await expired;
    expect(disk.has('routly.cookie')).toBe(false);
    expect(handoffCleanup).toHaveBeenCalledOnce();
  });

  it('retries failed local cleanup durably without a second DELETE', async () => {
    const held = await open();
    const disk = memoryStore();
    handoffCleanup.mockImplementationOnce(() => {
      throw new Error('fixture cleanup');
    });
    fetched.mockResolvedValueOnce(Response.json({ ok: true }));
    await expect(
      held.deleteAccount({ password: 'fixture-password', code: '123456' }),
    ).rejects.toThrow('fixture cleanup');
    expect(disk.has('routly.deletion')).toBe(true);
    await expect(held.signIn(BASE, 'another@example.test', 'fixture-password')).rejects.toThrow(
      'cleanup',
    );
    await held.retryDeletion();
    expect(disk.has('routly.cookie')).toBe(false);
    expect(disk.has('routly.deletion')).toBe(false);
    expect(fetched).toHaveBeenCalledOnce();
  });

  it.each([201, 204])(
    'refuses non-200 status %i and clears neither cache nor auth',
    async (status) => {
      const held = await open();
      memoryStore();
      fetched.mockResolvedValueOnce(
        status === 204 ? new Response(null, { status }) : Response.json({}, { status }),
      );
      await expect(
        held.deleteAccount({ password: 'fixture-password', code: '123456' }),
      ).rejects.toMatchObject({ status });
      expect(store.remove).not.toHaveBeenCalled();
      expect(handoffCleanup).not.toHaveBeenCalled();
    },
  );

  it('retries a fresh provider using only the durable accepted marker', async () => {
    const disk = memoryStore();
    disk.set(
      'routly.deletion',
      JSON.stringify({
        base: BASE,
        cookie: 'fixture-cookie',
        owner: 'person',
        deleted: true,
      }),
    );
    await session().retryDeletion();
    expect(disk.has('routly.cookie')).toBe(false);
    expect(disk.has('routly.deletion')).toBe(false);
    expect(fetched).not.toHaveBeenCalled();
    expect(handoffCleanup).toHaveBeenCalledOnce();
  });

  it('keeps another account revocation when deleting this account', async () => {
    const held = await open();
    const disk = memoryStore();
    disk.set('routly.signout', JSON.stringify({ base: NEXT, cookie: 'other' }));
    fetched.mockResolvedValueOnce(Response.json({ ok: true }));
    await held.deleteAccount({ password: 'fixture-password', code: '123456' });
    expect(disk.has('routly.signout')).toBe(true);
    expect(store.remove).not.toHaveBeenCalledWith('routly.signout');
  });

  it('surfaces storage failure instead of accepting a marker-free deletion', async () => {
    const held = await open();
    store.get.mockRejectedValueOnce(new Error('fixture locked store'));
    fetched.mockResolvedValueOnce(Response.json({ ok: true }));
    await expect(
      held.deleteAccount({ password: 'fixture-password', code: '123456' }),
    ).rejects.toThrow('fixture locked store');
    expect(store.remove).not.toHaveBeenCalled();
    expect(handoffCleanup).not.toHaveBeenCalled();
  });

  it('shares an in-flight destructive request and writes acceptance only once', async () => {
    const held = await open();
    const accepted = Promise.withResolvers<Response>();
    fetched.mockReturnValueOnce(accepted.promise);
    const body = { password: 'fixture-password', code: '123456' };
    const first = held.deleteAccount(body);
    const second = held.deleteAccount(body);
    expect(fetched).toHaveBeenCalledOnce();
    accepted.resolve(Response.json({ ok: true }));
    await Promise.all([first, second]);
    expect(store.set).toHaveBeenCalledTimes(1);
    expect(store.set.mock.calls[0]?.[0]).toBe('routly.deletion');
  });

  it('times out an independent DELETE without cancelling the saved session', async () => {
    const held = await open();
    vi.useFakeTimers();
    try {
      fetched.mockImplementationOnce(
        (_url, init) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new Error('fixture abort')));
          }),
      );
      const removing = held.deleteAccount({ password: 'fixture-password', code: '123456' });
      const outcome = expect(removing).rejects.toThrow('did not answer in time');
      await vi.advanceTimersByTimeAsync(LIMITS.timeoutMs);
      await outcome;
      expect(store.remove).not.toHaveBeenCalled();
      expect(handoffCleanup).not.toHaveBeenCalled();
      expect(cookieMirror).not.toHaveBeenCalledWith(null);
    } finally {
      vi.useRealTimers();
    }
  });
});
