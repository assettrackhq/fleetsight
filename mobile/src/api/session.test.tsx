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
    await expect(login).rejects.toMatchObject({ cancelled: true });
    await expect(exited).resolves.toBeUndefined();
    expect(store.set).not.toHaveBeenCalledWith('routly.install', BASE);
    expect(store.set).not.toHaveBeenCalledWith(
      'routly.cookie',
      expect.anything(),
      expect.anything(),
    );
    expect(cookieMirror).toHaveBeenLastCalledWith(null);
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
