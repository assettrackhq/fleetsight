import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { holdCookie } from '@/api/client';
import {
  createFixtureTransport,
  FIXTURE_ORIGIN,
  INVITATION_FIXTURE,
} from '@/api/navigation.fixture';
import { signInAfterJoin } from './handoff';
import { joinInstall } from './join';

vi.hoisted(() => Object.assign(globalThis, { __DEV__: true }));
vi.mock('expo-secure-store', () => ({ getItemAsync: vi.fn() }));

const NAME = 'Nina Example';
const base = FIXTURE_ORIGIN;
const logs: unknown[] = [];

beforeEach(() => {
  vi.stubGlobal('__DEV__', true);
  logs.length = 0;
  for (const method of ['debug', 'info', 'log', 'warn', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation((...args) => logs.push(args));
  }
});
afterEach(() => {
  holdCookie(null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function noSecretEvidence(captured: unknown): boolean {
  const text = JSON.stringify({ logs, captured });
  return !text.includes(INVITATION_FIXTURE.token) && !text.includes(INVITATION_FIXTURE.password);
}

describe('invitation transport fixture', () => {
  it('uses the typed request anonymously, with credentials omitted and no cookie', async () => {
    const observed: unknown[] = [];
    const fixture = createFixtureTransport((request) => observed.push(request));
    const requests: Array<{ url: string; init?: RequestInit }> = [];
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      requests.push({ url: request.url, init });
      return fixture.fetch(request, init);
    });
    holdCookie('fs_session=must-not-leave-this-device');
    await expect(
      joinInstall(
        base,
        INVITATION_FIXTURE.token,
        NAME,
        INVITATION_FIXTURE.password,
        new AbortController().signal,
      ),
    ).resolves.toEqual({ ok: true });
    expect(requests).toHaveLength(1);
    const request = requests[0];
    expect(new URL(request?.url ?? '').pathname).toBe('/v1/users/join');
    expect(request?.init?.method).toBe('POST');
    expect(request?.init?.credentials).toBe('omit');
    const body = JSON.parse(String(request?.init?.body)) as Record<string, unknown>;
    expect(body.token === INVITATION_FIXTURE.token).toBe(true);
    expect(body.name).toBe(NAME);
    expect(body.password === INVITATION_FIXTURE.password).toBe(true);
    expect(Object.keys(body).sort()).toEqual(['name', 'password', 'token']);
    expect(new Headers(request?.init?.headers).has('Cookie')).toBe(false);
    expect(observed).toEqual([{ method: 'POST', path: '/v1/users/join', query: [], status: 201 }]);
    expect(noSecretEvidence({ observed, journal: fixture.requests })).toBe(true);
  });

  it('rejects a reused fixture token without retaining invitation material in its journal', async () => {
    const observed: unknown[] = [];
    const fixture = createFixtureTransport((request) => observed.push(request));
    const made = await fixture.fetch(`${base}/v1/users/join`, {
      method: 'POST',
      credentials: 'omit',
      body: JSON.stringify({
        token: 'fixture-used-or-expired-token',
        name: NAME,
        password: INVITATION_FIXTURE.password,
      }),
    });
    expect(made.status).toBe(400);
    expect(noSecretEvidence({ observed, journal: fixture.requests })).toBe(true);
  });

  it('builds the sign-in handoff synchronously without retaining the invitation', () => {
    expect(signInAfterJoin(base)).toEqual({ pathname: '/sign-in', params: { base } });
    expect(() => signInAfterJoin('not an install')).toThrow();
    expect(noSecretEvidence(signInAfterJoin(base))).toBe(true);
  });
});
