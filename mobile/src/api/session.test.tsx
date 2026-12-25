import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

const BASE = 'https://fleet.example.com';
const fetched = vi.fn<typeof fetch>();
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

  it('refuses non-TLS installs before sending a password', async () => {
    await expect(session().signIn('http://fleet.example.com', 'a@b.co', 'secret')).rejects.toThrow(
      'must start with https://',
    );
    expect(fetched).not.toHaveBeenCalled();
  });

  it('treats a 401 sign-out as already gone rather than retaining a failed write', async () => {
    fetched.mockResolvedValue(Response.json({ error: 'gone' }, { status: 401 }));
    const forget = vi.fn().mockResolvedValue(undefined);
    await closeSession(BASE, 'session-secret', forget);
    expect(store.set).not.toHaveBeenCalledWith(
      'routly.signout',
      expect.anything(),
      expect.anything(),
    );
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
