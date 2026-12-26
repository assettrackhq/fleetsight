import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { LIMITS } from '../config/limits';
import {
  FIXTURE_ORIGIN,
  type FixtureRequest,
  fixtureTransport,
  installFixtureTransport,
  read,
  requestPath,
  wrote,
} from './fixtures';
import {
  createFixtureTransport,
  navigationReads,
  navigationWrites,
  screenReads,
  screenWrites,
} from './navigation.fixture';

const originalFetch = globalThis.fetch;
beforeEach(() => {
  vi.stubGlobal('__DEV__', true);
  vi.stubEnv('EXPO_PUBLIC_MOBILE_FIXTURE', 'navigation');
  vi.stubEnv('EXPO_PUBLIC_ROUTLY_URL', FIXTURE_ORIGIN);
});
afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('the navigation evidence installer', () => {
  test.each([
    { mode: undefined },
    { mode: 'other' },
    { mode: 'navigation', origin: 'https://example.test' },
  ])('does not silently replace real transport: %o', ({ mode, origin }) => {
    vi.stubEnv('EXPO_PUBLIC_MOBILE_FIXTURE', mode ?? '');
    if (origin) vi.stubEnv('EXPO_PUBLIC_ROUTLY_URL', origin);
    expect(() => installFixtureTransport(createFixtureTransport)).toThrow(
      'Fixture evidence requires',
    );
    expect(globalThis.fetch).toBe(originalFetch);
  });

  test('reports only the already-sanitized request to the pinned local collector', async () => {
    const reports = vi.fn(
      async (_url: RequestInfo | URL, _init?: RequestInit) => new Response(null, { status: 204 }),
    );
    vi.stubGlobal('fetch', reports);
    const fixture = installFixtureTransport(createFixtureTransport);
    expect(fixture.requests).toEqual([]);
    const form = await fixture.fetch(`${FIXTURE_ORIGIN}/v1/auth/sign-in`, {
      method: 'POST',
      body: JSON.stringify({ email: 'evidence@fixture.invalid', password: 'fixture-password' }),
    });
    expect(form.status).toBe(200);
    expect(reports).toHaveBeenCalledOnce();
    expect(reports.mock.calls[0]?.[0]).toBe('http://127.0.0.1:8090/request');
    expect(reports.mock.calls[0]?.[1]?.body).not.toMatch(
      /password|fs_session|fixture-session|@fixture\.invalid/,
    );
    expect(JSON.parse(String(reports.mock.calls[0]?.[1]?.body))).toEqual({
      method: 'POST',
      path: '/v1/auth/sign-in',
      query: [],
      status: 200,
    });
    expect(globalThis.__routlyFixture?.requests()).toEqual(fixture.requests);
  });
});

describe('the transport refusal and provenance rules', () => {
  test('a reported observation contains no secret request material', async () => {
    const send = vi.fn<(request: FixtureRequest) => void>();
    const fleet = navigationReads.find((item) => item.path === '/v1/vehicles');
    if (!fleet) throw new Error('Navigation must include its fleet.');
    const fixture = fixtureTransport((url) => read(url, fleet), send);
    await fixture.fetch(`${FIXTURE_ORIGIN}/v1/vehicles`, { headers: { Cookie: 'secret' } });
    expect(send).toHaveBeenCalledWith({
      method: 'GET',
      path: '/v1/vehicles',
      query: [],
      status: 200,
    });
    expect(fixture.requests).toHaveLength(1);
  });

  test('a cold launch requires sign-in before every listed navigation read succeeds', async () => {
    const fixture = createFixtureTransport();
    expect((await fixture.fetch(`${FIXTURE_ORIGIN}/v1/auth/me`)).status).toBe(401);
    await fixture.fetch(`${FIXTURE_ORIGIN}/v1/auth/sign-in`, {
      method: 'POST',
      body: JSON.stringify({ email: 'evidence@fixture.invalid', password: 'fixture-password' }),
    });
    const headers = { Cookie: 'fs_session=fixture-session' };
    for (const item of navigationReads) {
      const url = new URL(requestPath(item), FIXTURE_ORIGIN);
      for (const [name, value] of item.query ?? []) url.searchParams.set(name, value);
      expect((await fixture.fetch(url, { headers })).status).toBe(200);
    }
    expect(fixture.requests.map(({ path, status }) => ({ path, status })).slice(0, 3)).toEqual([
      { path: '/v1/auth/me', status: 401 },
      { path: '/v1/auth/sign-in', status: 200 },
      { path: '/v1/auth/me', status: 200 },
    ]);
    expect(fixture.requests).toHaveLength(navigationReads.length + 2);
    expect(JSON.stringify(fixture.requests)).not.toMatch(/fs_session|fixture-session/);
  });

  test('the Fleet access read has a listed viewer answer in the request journal', async () => {
    expect(navigationReads.some((item) => item.path === '/v1/users/allowed')).toBe(true);
    const fixture = createFixtureTransport();
    const reply = await fixture.fetch(`${FIXTURE_ORIGIN}/v1/users/allowed`);
    expect(reply.status).toBe(200);
    const answer = (await reply.json()) as {
      role: string;
      actions: string[];
      allowed: string[];
    };
    expect(answer.role).toBe('viewer');
    expect(answer.allowed).toEqual(['video.watch', 'report.run', 'alerts.read']);
    expect(answer.actions).toContain('settings.write');
    expect(answer.allowed).not.toContain('settings.write');
    expect(fixture.requests).toEqual([
      { method: 'GET', path: '/v1/users/allowed', query: [], status: 200 },
    ]);
  });

  test('screen-only reads answer in fixture mode without joining the hosted expected list', async () => {
    // The hosted navigation flow opens Fleet, Events, Find, Videos and the account forms; its
    // journal must not require zone detail, group or visit answers no screen there requests.
    for (const read of screenReads) {
      expect(navigationReads.some((hosted) => hosted.path === read.path)).toBe(false);
    }
    const fixture = createFixtureTransport();
    expect((await fixture.fetch(`${FIXTURE_ORIGIN}/v1/zones/fixture-yard`)).status).toBe(200);
    expect((await fixture.fetch(`${FIXTURE_ORIGIN}/v1/unit-groups`)).status).toBe(200);
    const visits = `/v1/zones/fixture-yard/visits?pageSize=${LIMITS.pageSize}`;
    expect((await fixture.fetch(`${FIXTURE_ORIGIN}${visits}&page=1`)).status).toBe(200);
    expect((await fixture.fetch(`${FIXTURE_ORIGIN}${visits}&page=9`)).status).toBe(400);
  });

  test('the persisted fixture cookie authenticates a new process', async () => {
    const previous = createFixtureTransport();
    const signIn = await previous.fetch(`${FIXTURE_ORIGIN}/v1/auth/sign-in`, {
      method: 'POST',
      body: JSON.stringify({ email: 'evidence@fixture.invalid', password: 'fixture-password' }),
    });
    expect(signIn.status).toBe(200);
    const next = createFixtureTransport();
    expect((await next.fetch(`${FIXTURE_ORIGIN}/v1/auth/me`)).status).toBe(401);
    expect(
      (await next.fetch(`${FIXTURE_ORIGIN}/v1/auth/me`, { headers: { Cookie: 'wrong' } })).status,
    ).toBe(401);
    expect(
      (
        await next.fetch(`${FIXTURE_ORIGIN}/v1/auth/me`, {
          headers: { Cookie: 'fs_session=fixture-session' },
        })
      ).status,
    ).toBe(200);
  });

  test('a listed write answers with its exact status and journals no secret body', async () => {
    const send = vi.fn<(request: FixtureRequest) => void>();
    const fixture = fixtureTransport(
      (url, init) =>
        init?.method?.toUpperCase() === 'POST' && url.pathname === '/v1/auth/password'
          ? { status: 401, answer: { error: 'wrong password' } }
          : null,
      send,
      [
        wrote({
          method: 'post',
          path: '/v1/auth/password',
          status: 401,
          answer: { error: 'wrong password' },
        }),
      ],
    );
    const reply = await fixture.fetch(`${FIXTURE_ORIGIN}/v1/auth/password`, {
      method: 'POST',
      body: JSON.stringify({ current: 'old-secret', next: 'a-long-new-secret' }),
    });
    expect(reply.status).toBe(401);
    expect(await reply.json()).toEqual({ error: 'wrong password' });
    expect(send).toHaveBeenCalledWith({
      method: 'POST',
      path: '/v1/auth/password',
      query: [],
      status: 401,
    });
    expect(JSON.stringify(send.mock.calls)).not.toMatch(/old-secret|a-long-new-secret/);
  });

  test('account fixtures answer every listed screen write and refuse unlisted ones', async () => {
    const fixture = createFixtureTransport();
    expect(screenWrites.length).toBeGreaterThan(0);
    for (const write of screenWrites) {
      const reply = await fixture.fetch(`${FIXTURE_ORIGIN}${write.path}`, {
        method: write.method,
        headers: { Cookie: 'fs_session=fixture-session' },
      });
      expect(reply.status, `${write.method} ${write.path}`).toBe(write.status);
      if (write.status === 200 && write.path === '/v1/auth/profile') {
        expect(await reply.json()).toMatchObject({ id: 'fixture-user' });
      }
    }
    expect(screenWrites.some((write) => write.method === 'PUT')).toBe(true);
    expect(
      (await fixture.fetch(`${FIXTURE_ORIGIN}/v1/auth/timezone`, { method: 'PUT' })).status,
    ).toBe(405);
    expect(
      (await fixture.fetch(`${FIXTURE_ORIGIN}/v1/auth/profile?unexpected=1`, { method: 'PUT' }))
        .status,
    ).toBe(400);
  });

  test('screen-only writes stay out of the hosted navigation expected journal', () => {
    expect(navigationWrites.length).toBeGreaterThan(0);
    expect(screenWrites.length).toBeGreaterThan(0);
    for (const write of screenWrites) {
      expect(
        navigationWrites.some(
          (hosted) => hosted.method === write.method && hosted.path === write.path,
        ),
      ).toBe(false);
    }
  });

  test('wrong origin, unexpected query, missing path and write are distinct visible refusals', async () => {
    const fixture = createFixtureTransport();
    expect((await fixture.fetch('https://example.test/v1/vehicles')).status).toBe(503);
    expect((await fixture.fetch(`${FIXTURE_ORIGIN}/v1/vehicles?q=unexpected`)).status).toBe(400);
    expect((await fixture.fetch(`${FIXTURE_ORIGIN}/v1/passes`)).status).toBe(503);
    expect((await fixture.fetch(`${FIXTURE_ORIGIN}/v1/zones`, { method: 'POST' })).status).toBe(
      405,
    );
    expect(fixture.requests.map(({ status }) => status)).toEqual([503, 400, 503, 405]);
  });
});
