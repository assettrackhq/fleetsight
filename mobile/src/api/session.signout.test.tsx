import { act } from 'react';
import { create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PendingSignOut } from '@/account/PendingSignOut';
import { LIMITS } from '@/config/limits';
import { holdCookie } from './client';
import { type Session, SessionProvider, useSession } from './session';
import { abandonSignOut, retryRevocations } from './sign-out';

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
vi.mock('../media/handoff', () => ({ clearHandoffFiles: vi.fn() }));
vi.mock('@/ui', () => ({ Button: 'x-button', Refusal: 'x-refusal', Txt: 'x-text' }));

const BASE = 'https://fleet.example.com';
const NEXT = 'https://next.example.com';
const owed = (cookie: string, base = BASE) => ({ base, cookie, owner: `${cookie}-person` });

let disk: Map<string, string>;
let held: Session | null = null;
let mounted: ReactTestRenderer | undefined;
/** What the install answers to a sign-out, by the cookie it carries. */
let revoke: (cookie: string, init?: RequestInit) => Promise<Response>;
const revoked: string[] = [];

const Capture = () => {
  held = useSession();
  return <PendingSignOut />;
};
const tick = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
const start = async () => {
  await act(async () => {
    mounted = create(
      <SessionProvider>
        <Capture />
      </SessionProvider>,
    );
  });
  await tick();
};
const stop = () => act(async () => mounted?.unmount());
const restart = async () => {
  await stop();
  holdCookie(null);
  await start();
};
const pending = () => JSON.parse(disk.get('routly.signout') ?? 'null');
const signIn = (base: string) =>
  act(async () => {
    await expect(held?.signIn(base, 'person@example.com', 'fixture-password')).resolves.toBe('in');
  });
const abandonButton = () => mounted?.root.findAll((node) => String(node.type) === 'x-button')[0];

const offline = () => Promise.reject(new Error('offline'));
const never = () => new Promise<Response>(() => {});

beforeEach(() => {
  disk = new Map([
    ['routly.install', BASE],
    ['routly.cookie', 'old'],
  ]);
  store.get.mockImplementation(async (key: string) => disk.get(key) ?? null);
  store.set.mockImplementation(async (key: string, value: string) => void disk.set(key, value));
  store.remove.mockImplementation(async (key: string) => void disk.delete(key));
  revoked.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (url, init) => {
      const cookie = new Headers(init?.headers).get('Cookie')?.replace('fs_session=', '');
      if (String(url).endsWith('/v1/auth/sign-out')) {
        revoked.push(cookie ?? '');
        return revoke(cookie ?? '', init);
      }
      if (String(url).endsWith('/v1/auth/sign-in')) {
        return Response.json(
          { id: 'new-person' },
          { headers: { 'Set-Cookie': 'fs_session=new; HttpOnly; Secure' } },
        );
      }
      return cookie
        ? Response.json({ id: `${cookie}-person` })
        : Response.json({ error: 'signed out' }, { status: 401 });
    }),
  );
});

afterEach(async () => {
  await stop();
  store.get.mockImplementation(async (key: string) => disk.get(key) ?? null);
  store.remove.mockImplementation(async (key: string) => void disk.delete(key));
  await act(() => abandonSignOut());
  holdCookie(null);
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it('clears the cookie and records the revocation while the install has not answered', async () => {
  revoke = never;
  await start();
  expect(held).toMatchObject({ phase: 'in', headers: { Cookie: 'fs_session=old' } });
  const order: string[] = [];
  store.set.mockImplementation(async (key: string, value: string) => {
    order.push(`set ${key}`);
    disk.set(key, value);
  });
  store.remove.mockImplementation(async (key: string) => {
    order.push(`remove ${key}`);
    disk.delete(key);
  });

  await act(() => held!.signOut());

  expect(held).toMatchObject({ phase: 'out', me: null, headers: {} });
  expect(order).toEqual(['set routly.signout', 'remove routly.cookie']);
  expect(pending()).toEqual(owed('old'));
  expect(revoked).toEqual(['old']);
});

it.each([
  ['a success', () => Response.json({ ok: true })],
  ['a session already gone', () => Response.json({ error: 'gone' }, { status: 401 })],
])('retires the revocation on %s', async (_name, answer) => {
  const answered = Promise.withResolvers<Response>();
  revoke = () => answered.promise;
  await start();
  await act(() => held!.signOut());
  expect(pending()).toEqual(owed('old'));

  answered.resolve(answer());
  await tick();
  expect(disk.has('routly.signout')).toBe(false);
  expect(abandonButton()).toBeUndefined();
});

it.each([
  ['is refused', async () => Response.json({ error: 'unavailable' }, { status: 503 })],
  ['loses the network', offline],
  ['is aborted', () => Promise.reject(new DOMException('Aborted', 'AbortError'))],
])('keeps the revocation when the request %s, and the next start confirms it', async (_n, fail) => {
  revoke = fail;
  await start();
  await act(() => held!.signOut());
  await tick();
  expect(held?.phase).toBe('out');
  expect(disk.has('routly.cookie')).toBe(false);
  expect(pending()).toEqual(owed('old'));
  expect(abandonButton()).toBeDefined();

  revoke = async () => Response.json({ ok: true });
  await restart();
  expect(revoked).toEqual(['old', 'old']);
  expect(disk.has('routly.signout')).toBe(false);
  expect(held).toMatchObject({ phase: 'out', headers: {} });
  expect(abandonButton()).toBeUndefined();
});

it('keeps the revocation when the request runs out of time', async () => {
  revoke = (_cookie, init) =>
    new Promise((_, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
    });
  await start();
  vi.useFakeTimers();
  await act(() => held!.signOut());
  await act(() => vi.advanceTimersByTimeAsync(LIMITS.timeoutMs));
  expect(pending()).toEqual(owed('old'));
  expect(abandonButton()).toBeDefined();
});

it('does not restore a cookie whose sign-out was recorded before the app stopped', async () => {
  disk.set('routly.signout', JSON.stringify(owed('old')));
  revoke = never;
  await start();
  expect(held).toMatchObject({ phase: 'out', headers: {} });
  expect(disk.has('routly.cookie')).toBe(false);
  expect(pending()).toEqual(owed('old'));
});

it.each([
  '',
  '[]',
  '{',
  JSON.stringify({ base: BASE, cookie: 7 }),
  JSON.stringify({ base: BASE, cookie: '  \n' }),
  JSON.stringify({ base: '', cookie: 'old' }),
  JSON.stringify({ base: 'not-an-install', cookie: 'old' }),
])('fails closed when the pending sign-out record is unreadable: %s', async (invalid) => {
  disk.set('routly.signout', invalid);
  revoke = async () => Response.json({ ok: true });
  await start();
  expect(held).toMatchObject({ phase: 'out', headers: {} });
  expect(disk.get('routly.cookie')).toBe('old');
  expect(disk.get('routly.signout')).toBe(invalid);
  expect(revoked).toEqual([]);
  expect(abandonButton()).toBeDefined();

  await act(() =>
    expect(held!.signIn(NEXT, 'person@example.com', 'fixture-password')).rejects.toThrow(),
  );
  expect(disk.get('routly.install')).toBe(BASE);
  expect(disk.get('routly.cookie')).toBe('old');

  await act(async () => abandonButton()?.props.onPress());
  expect(disk.has('routly.cookie')).toBe(false);
  expect(disk.has('routly.signout')).toBe(false);
  expect(abandonButton()).toBeUndefined();
});

it('retains an unreadable marker when its stored cookie cannot be removed', async () => {
  disk.set('routly.signout', '{');
  revoke = never;
  await start();
  store.remove.mockImplementation(async (key: string) => {
    if (key === 'routly.cookie') throw new Error('Fixture locked credential store');
    disk.delete(key);
  });
  await act(async () => abandonButton()?.props.onPress());

  expect(disk.get('routly.signout')).toBe('{');
  await restart();
  expect(held).toMatchObject({ phase: 'out', headers: {} });
  expect(disk.get('routly.cookie')).toBe('old');
  expect(disk.get('routly.signout')).toBe('{');
});

it('fails closed when a pending session has no shared install identity', async () => {
  disk.delete('routly.install');
  disk.set('routly.signout', JSON.stringify(owed('old')));
  vi.stubEnv('EXPO_PUBLIC_ROUTLY_URL', BASE);
  revoke = never;
  await start();

  expect(held).toMatchObject({ phase: 'out', headers: {} });
  expect(held?.trouble).toContain('stored install is missing');
  expect(disk.get('routly.cookie')).toBe('old');
  expect(pending()).toEqual(owed('old'));
  await act(async () =>
    expect(held!.signIn(BASE, 'person@example.com', 'fixture-password')).rejects.toThrow(
      'stored install is missing',
    ),
  );
  expect(abandonButton()).toBeDefined();
  await act(async () => abandonButton()?.props.onPress());
  expect(disk.has('routly.cookie')).toBe(false);
  expect(disk.has('routly.signout')).toBe(false);
  await restart();
  expect(held).toMatchObject({ phase: 'out', headers: {} });
});

it('offers explicit abandonment on a cold start without an install fallback', async () => {
  disk.delete('routly.install');
  disk.set('routly.signout', JSON.stringify(owed('old')));
  revoke = never;
  await start();

  expect(held).toMatchObject({ phase: 'out', headers: {} });
  expect(abandonButton()).toBeDefined();
  expect(disk.get('routly.cookie')).toBe('old');
  expect(pending()).toEqual(owed('old'));
  await act(async () => abandonButton()?.props.onPress());
  expect(disk.has('routly.cookie')).toBe(false);
  expect(disk.has('routly.signout')).toBe(false);
  await restart();
  expect(abandonButton()).toBeUndefined();
});

it('continues every revocation when the optional install lookup fails', async () => {
  disk.delete('routly.cookie');
  disk.set('routly.signout', JSON.stringify([owed('old'), owed('older')]));
  store.get.mockImplementation(async (key: string) => {
    if (key === 'routly.install') throw new Error('Fixture unavailable identity');
    return disk.get(key) ?? null;
  });
  revoke = async () => Response.json({ ok: true });

  await expect(retryRevocations()).resolves.toBeUndefined();

  expect(revoked).toEqual(['old', 'older']);
  // The rejected identity read must also preserve retirement's fail-closed guard.
  expect(pending()).toEqual([owed('old'), owed('older')]);
});

it('offers explicit abandonment after an accepted answer loses its install identity', async () => {
  disk.delete('routly.install');
  disk.set('routly.signout', JSON.stringify(owed('old')));
  revoke = async () => Response.json({ ok: true });
  await start();

  expect(held).toMatchObject({ phase: 'out', headers: {} });
  expect(abandonButton()).toBeDefined();
  expect(pending()).toEqual(owed('old'));
  await act(async () => abandonButton()?.props.onPress());
  expect(disk.has('routly.cookie')).toBe(false);
  expect(disk.has('routly.signout')).toBe(false);
});

it('keeps a marker whose install is missing when its answer arrives', async () => {
  const answered = Promise.withResolvers<Response>();
  revoke = () => answered.promise;
  await start();
  await act(() => held!.signOut());
  disk.delete('routly.install');
  disk.set('routly.cookie', 'old');

  answered.resolve(Response.json({ ok: true }));
  await tick();
  expect(pending()).toEqual(owed('old'));
  await restart();
  expect(held).toMatchObject({ phase: 'out', headers: {} });
  expect(pending()).toEqual(owed('old'));
});

it('uses the install and cookie together when retiring a recorded sign-out', async () => {
  const answered = Promise.withResolvers<Response>();
  revoke = () => answered.promise;
  await start();
  await act(() => held!.signOut());
  await signIn(NEXT);
  // A later install may receive the same opaque value without owning the old pending session.
  disk.set('routly.cookie', 'old');
  answered.resolve(Response.json({ ok: true }));
  await tick();
  expect(pending()).toBeNull();
  expect(disk.get('routly.cookie')).toBe('old');
});
it('starts and signs in while a recorded revocation is still unanswered', async () => {
  disk.delete('routly.cookie');
  disk.set('routly.signout', JSON.stringify(owed('old')));
  const answered = Promise.withResolvers<Response>();
  revoke = () => answered.promise;
  await start();
  expect(held?.phase).toBe('out');
  await signIn(BASE);
  expect(held?.phase).toBe('in');

  answered.resolve(Response.json({ ok: true }));
  await tick();
  expect(disk.has('routly.signout')).toBe(false);
  expect(disk.get('routly.cookie')).toBe('new');
  expect(held).toMatchObject({ phase: 'in', headers: { Cookie: 'fs_session=new' } });
});

it.each([
  ['succeeds', () => Promise.resolve(Response.json({ ok: true }))],
  ['fails', offline],
])('keeps a later sign-in when the older revocation %s', async (_name, finish) => {
  const answered = Promise.withResolvers<Response>();
  revoke = () => answered.promise;
  await start();
  await act(() => held!.signOut());
  await signIn(NEXT);

  answered.resolve(finish());
  await tick();
  expect(disk.get('routly.install')).toBe(NEXT);
  expect(disk.get('routly.cookie')).toBe('new');
  expect(held).toMatchObject({
    phase: 'in',
    base: NEXT,
    me: { id: 'new-person' },
    headers: { Cookie: 'fs_session=new' },
  });
});

it('keeps each unconfirmed sign-out until its own answer', async () => {
  revoke = offline;
  await start();
  await act(() => held!.signOut());
  await signIn(NEXT);
  await act(() => held!.signOut());
  await tick();
  expect(pending()).toEqual([owed('old'), owed('new', NEXT)]);

  revoke = (cookie) =>
    cookie === 'old' ? Promise.resolve(Response.json({ ok: true })) : offline();
  await restart();
  expect(pending()).toEqual(owed('new', NEXT));
});

it('abandons the revocation on request without restoring the session', async () => {
  revoke = offline;
  await start();
  await act(() => held!.signOut());
  await tick();
  await act(async () => abandonButton()?.props.onPress());
  expect(disk.has('routly.signout')).toBe(false);
  expect(abandonButton()).toBeUndefined();
  expect(held).toMatchObject({ phase: 'out', headers: {} });

  await restart();
  expect(revoked).toEqual(['old']);
  expect(held).toMatchObject({ phase: 'out', headers: {} });
  expect(disk.has('routly.cookie')).toBe(false);
});

it('keeps the record while the stored cookie cannot be removed', async () => {
  revoke = offline;
  await start();
  store.remove.mockRejectedValue(new Error('Fixture locked store'));
  await act(() => held!.signOut());
  await tick();
  await act(async () => abandonButton()?.props.onPress());
  expect(pending()).toEqual(owed('old'));
  expect(disk.get('routly.cookie')).toBe('old');
  await restart();
  expect(held).toMatchObject({ phase: 'out', headers: {} });

  store.remove.mockImplementation(async (key: string) => void disk.delete(key));
  await act(async () => abandonButton()?.props.onPress());
  expect(disk.has('routly.cookie')).toBe(false);
  expect(disk.has('routly.signout')).toBe(false);
});
