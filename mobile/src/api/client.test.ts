import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LIMITS } from '@/config/limits';
import { ApiError, call, cancelRequests, endpoint, holdCookie, refusal, send } from './client';
import { TIME_ZONE_HEADER } from './schema';

const RETRY_AFTER_MAX_MS = 5_000;
const BASE = 'https://fleet.example.com/';
const fetched = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubGlobal('fetch', fetched);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  fetched.mockReset();
  holdCookie(null);
  cancelRequests();
});

/** A server that never answers and gives up only when the request is aborted. */
const silent: typeof fetch = (_url, init) =>
  new Promise((_, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
  });

describe('endpoint', () => {
  it('encodes path parameters and query values', () => {
    expect(
      endpoint(BASE, '/v1/vehicles/{id}/days', { id: 'a/b c' }, { q: 'x&y=é', from: '+02:00' }),
    ).toBe('https://fleet.example.com/v1/vehicles/a%2Fb%20c/days?q=x%26y%3D%C3%A9&from=%2B02%3A00');
  });

  it('leaves out what is undefined or empty and keeps a zero', () => {
    expect(endpoint(BASE, '/v1/events', undefined, { q: '', group: undefined, page: 0 })).toBe(
      'https://fleet.example.com/v1/events?page=0',
    );
  });

  it('refuses a path parameter nobody passed', () => {
    expect(() => endpoint(BASE, '/v1/vehicles/{id}', {})).toThrow('/v1/vehicles/{id} needs a id');
  });
});

describe('call', () => {
  it('sends the held cookie and the phone zone, and parses the answer', async () => {
    holdCookie('fs_session=one');
    fetched.mockResolvedValue(Response.json({ user: null }));
    await expect(call(BASE, 'get', '/v1/auth/me')).resolves.toEqual({ user: null });
    const [url, init] = fetched.mock.calls[0] ?? [];
    expect(url).toBe('https://fleet.example.com/v1/auth/me');
    expect(init).toMatchObject({
      method: 'GET',
      credentials: 'omit',
      headers: { Cookie: 'fs_session=one', [TIME_ZONE_HEADER]: 'Europe/Berlin' },
    });
  });

  it('keeps the captured phone zone stable across sign-in and every later request', async () => {
    fetched.mockImplementation(async () => Response.json({ token: 'one' }));
    const signIn = call(BASE, 'post', '/v1/auth/sign-in', {
      body: { email: 'driver@example.test', password: 'secret' },
    });
    await expect(signIn).resolves.toEqual({ token: 'one' });
    holdCookie('fs_session=one');
    await call(BASE, 'get', '/v1/events');
    for (const [, init] of fetched.mock.calls) {
      expect(init?.headers).toHaveProperty(TIME_ZONE_HEADER, 'Europe/Berlin');
    }
    expect(fetched.mock.calls.every(([url]) => !String(url).includes('Europe/Berlin'))).toBe(true);
  });

  it('omits the optional header when the phone-zone capability is unavailable', async () => {
    vi.resetModules();
    const original = Intl.DateTimeFormat;
    const withoutZone = class extends original {
      constructor(locales?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions) {
        if (!options?.timeZone) throw new RangeError('resolvedOptions is unavailable');
        super(locales, options);
      }
    };
    vi.stubGlobal('Intl', { ...Intl, DateTimeFormat: withoutZone });
    fetched.mockResolvedValue(Response.json({ events: [] }));

    try {
      const { call: callWithoutZone } = await import('./client');
      await callWithoutZone(BASE, 'get', '/v1/events');
      expect(new Headers(fetched.mock.calls[0]?.[1]?.headers).has(TIME_ZONE_HEADER)).toBe(false);
    } finally {
      vi.stubGlobal('Intl', { ...Intl, DateTimeFormat: original });
      vi.resetModules();
    }
  });

  it('omits an invalid captured device zone from sign-in and later calls', async () => {
    const original = Intl.DateTimeFormat;
    for (const zone of ['Not/AZone', '+02:00']) {
      vi.resetModules();
      const invalidZone = class extends original {
        override resolvedOptions(): Intl.ResolvedDateTimeFormatOptions {
          return { ...super.resolvedOptions(), timeZone: zone };
        }
      };
      vi.stubGlobal('Intl', { ...Intl, DateTimeFormat: invalidZone });
      fetched.mockImplementation(async () => Response.json({ user: null }));

      try {
        const { call: callWithoutZone } = await import('./client');
        await callWithoutZone(BASE, 'post', '/v1/auth/sign-in', {
          body: { email: 'driver@example.test', password: 'secret' },
        });
        await callWithoutZone(BASE, 'get', '/v1/auth/me');
        expect(fetched).toHaveBeenCalledTimes(2);
        for (const [, init] of fetched.mock.calls) {
          expect(new Headers(init?.headers).has(TIME_ZONE_HEADER)).toBe(false);
        }
      } finally {
        vi.stubGlobal('Intl', { ...Intl, DateTimeFormat: original });
        vi.resetModules();
        fetched.mockReset();
      }
    }
  });

  it('answers undefined for 204', async () => {
    fetched.mockResolvedValue(new Response(null, { status: 204 }));
    await expect(call(BASE, 'get', '/v1/auth/me')).resolves.toBeUndefined();
  });

  it('carries the status and the reason of a refusal', async () => {
    fetched.mockResolvedValue(Response.json({ error: 'not signed in' }, { status: 401 }));
    const failure = await call(BASE, 'get', '/v1/auth/me').catch((reason: unknown) => reason);
    expect(failure).toBeInstanceOf(ApiError);
    expect(failure).toMatchObject({ status: 401, message: 'Not signed in' });
  });

  it('names the install when it cannot be reached', async () => {
    fetched.mockRejectedValue(new TypeError('refused'));
    await expect(call(BASE, 'get', '/v1/auth/me')).rejects.toMatchObject({
      status: 0,
      message: 'Cannot reach https://fleet.example.com. TypeError: refused',
    });
  });

  it('gives up after the timeout and bounded retries', async () => {
    vi.useFakeTimers();
    fetched.mockImplementation(silent);
    const failure = call(BASE, 'get', '/v1/auth/me').catch((reason: unknown) => reason);
    await vi.advanceTimersByTimeAsync(
      LIMITS.timeoutMs * LIMITS.readAttempts + LIMITS.retryPauseMs * (LIMITS.readAttempts - 1),
    );
    expect(await failure).toMatchObject({
      status: 0,
      message: 'The install did not answer in time.',
    });
    expect(fetched).toHaveBeenCalledTimes(LIMITS.readAttempts);
  });

  it('stops when the caller does and takes its listener off again', async () => {
    fetched.mockImplementation(silent);
    const caller = new AbortController();
    const removed = vi.spyOn(caller.signal, 'removeEventListener');
    const failure = call(BASE, 'get', '/v1/auth/me', { signal: caller.signal }).catch(
      (reason: unknown) => reason,
    );
    caller.abort();
    expect(await failure).toBeInstanceOf(ApiError);
    expect(removed).toHaveBeenCalledWith('abort', expect.any(Function));
  });

  it('accepts a contract success status other than 200', async () => {
    fetched.mockResolvedValue(Response.json({ state: 'pending', interval: 5 }, { status: 202 }));
    await expect(
      call(BASE, 'post', '/v1/device/token', { body: { deviceCode: 'ABCD' } }),
    ).resolves.toEqual({ state: 'pending', interval: 5 });
  });

  it('clears a raw send timeout after a failed write', async () => {
    vi.useFakeTimers();
    fetched.mockRejectedValue(new Error('offline'));
    await expect(
      send(BASE, 'post', '/v1/live/{vehicleId}', {
        params: { vehicleId: 'unit-1' },
        body: { channel: 1 },
      }),
    ).rejects.toThrow();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('retries a JSON-body deadline as a timeout, not owner cancellation', async () => {
    vi.useFakeTimers();
    fetched.mockImplementation((_url, init) => {
      const answer = Response.json({ user: null });
      vi.spyOn(answer, 'json').mockImplementation(
        () =>
          new Promise((_, reject) => {
            // A runtime reader may translate the abort into its own cancellation ApiError.
            init?.signal?.addEventListener('abort', () => reject(new ApiError(0, 'aborted', true)));
          }),
      );
      return Promise.resolve(answer);
    });
    const read = call(BASE, 'get', '/v1/auth/me').catch((reason: unknown) => reason);
    await vi.runAllTimersAsync();
    expect(await read).toMatchObject({
      status: 0,
      cancelled: false,
      message: 'The install did not answer in time.',
    });
    expect(fetched).toHaveBeenCalledTimes(LIMITS.readAttempts);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('cancels JSON consumption after headers for either cancellation lifetime', async () => {
    for (const cancel of ['caller', 'session'] as const) {
      const body = Promise.withResolvers<unknown>();
      const waiting = Promise.withResolvers<void>();
      const answer = Response.json({ id: 'old-session' });
      vi.spyOn(answer, 'json').mockImplementation(() => {
        waiting.resolve();
        return body.promise;
      });
      fetched.mockResolvedValueOnce(answer);
      const mine = new AbortController();
      const read = call(BASE, 'get', '/v1/auth/me', { signal: mine.signal });
      await waiting.promise;
      if (cancel === 'caller') mine.abort();
      else cancelRequests();
      await expect(read).rejects.toMatchObject({ status: 0, cancelled: true });
      body.resolve({ id: 'old-session' });
      expect(fetched).toHaveBeenCalledOnce();
      fetched.mockClear();
    }
  });

  it('cancels a pending terminal error body for either cancellation lifetime', async () => {
    for (const cancel of ['caller', 'session'] as const) {
      const body = Promise.withResolvers<unknown>();
      const waiting = Promise.withResolvers<void>();
      const answer = Response.json({ error: 'old refusal' }, { status: 401 });
      vi.spyOn(answer, 'json').mockImplementation(() => {
        waiting.resolve();
        return body.promise;
      });
      fetched.mockResolvedValueOnce(answer);
      const mine = new AbortController();
      const read = call(BASE, 'get', '/v1/auth/me', { signal: mine.signal });
      // Wait until refusal JSON is actually pending, not merely until headers resolve.
      await waiting.promise;
      if (cancel === 'caller') mine.abort();
      else cancelRequests();
      await expect(read).rejects.toMatchObject({ status: 0, cancelled: true });
      body.resolve({ error: 'old refusal' });
      expect(fetched).toHaveBeenCalledOnce();
      fetched.mockClear();
    }
  });

  it('retries only reads and waits for Retry-After', async () => {
    vi.useFakeTimers();
    holdCookie('fs_session=one');
    fetched
      .mockResolvedValueOnce(
        Response.json({ error: 'try later' }, { status: 503, headers: { 'Retry-After': '2' } }),
      )
      .mockResolvedValueOnce(Response.json({ user: null }));
    const pending = call(BASE, 'get', '/v1/auth/me');
    await vi.advanceTimersByTimeAsync(1_999);
    expect(fetched).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1);
    await expect(pending).resolves.toEqual({ user: null });
    expect(fetched).toHaveBeenCalledTimes(2);
    for (const [, init] of fetched.mock.calls) {
      expect(init?.headers).toMatchObject({
        Cookie: 'fs_session=one',
        [TIME_ZONE_HEADER]: 'Europe/Berlin',
      });
    }
  });

  it('honours an ordinary HTTP-date Retry-After before a successful retry', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-25T12:00:00Z'));
    fetched
      .mockResolvedValueOnce(
        Response.json(
          { error: 'try later' },
          {
            status: 503,
            headers: { 'Retry-After': 'Fri, 25 Dec 2026 12:00:02 GMT' },
          },
        ),
      )
      .mockResolvedValueOnce(Response.json({ user: null }));
    const pending = call(BASE, 'get', '/v1/auth/me');
    await vi.advanceTimersByTimeAsync(1_999);
    expect(fetched).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1);
    await expect(pending).resolves.toEqual({ user: null });
    expect(fetched).toHaveBeenCalledTimes(2);
  });

  it('caps a long Retry-After and returns the final refusal after three attempts', async () => {
    vi.useFakeTimers();
    fetched.mockResolvedValue(
      Response.json({ error: 'try later' }, { status: 503, headers: { 'Retry-After': '3600' } }),
    );
    const reading = call(BASE, 'get', '/v1/auth/me');
    const failure = reading.catch((reason: unknown) => reason);
    await vi.advanceTimersByTimeAsync(RETRY_AFTER_MAX_MS);
    expect(fetched).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(RETRY_AFTER_MAX_MS);
    expect(await failure).toMatchObject({
      status: 503,
      message: 'Try later',
      cancelled: false,
    });
    expect(fetched).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('cancels a capped Retry-After wait for either the caller or the session', async () => {
    vi.useFakeTimers();
    for (const cancel of ['caller', 'session'] as const) {
      fetched.mockResolvedValueOnce(
        Response.json({ error: 'try later' }, { status: 503, headers: { 'Retry-After': '3600' } }),
      );
      const mine = new AbortController();
      const reading = call(BASE, 'get', '/v1/auth/me', { signal: mine.signal });
      await vi.advanceTimersByTimeAsync(0);
      if (cancel === 'caller') mine.abort();
      else cancelRequests();
      await expect(reading).rejects.toMatchObject({ status: 0, cancelled: true });
      expect(fetched).toHaveBeenCalledOnce();
      expect(vi.getTimerCount()).toBe(0);
      fetched.mockClear();
    }
  });

  it('bounds failed read attempts but sends a failed write once', async () => {
    vi.useFakeTimers();
    fetched.mockResolvedValue(Response.json({ error: 'unavailable' }, { status: 503 }));
    const reading = call(BASE, 'get', '/v1/auth/me');
    const refused = expect(reading).rejects.toMatchObject({ status: 503 });
    await vi.runAllTimersAsync();
    await refused;
    expect(fetched).toHaveBeenCalledTimes(LIMITS.readAttempts);

    fetched.mockClear();
    fetched.mockResolvedValue(
      Response.json({ error: 'unavailable' }, { status: 503, headers: { 'Retry-After': '3600' } }),
    );
    await expect(
      call(BASE, 'post', '/v1/events/{id}/review', {
        params: { id: 'event-1' },
        body: { status: 'new' },
      }),
    ).rejects.toMatchObject({ status: 503 });
    expect(fetched).toHaveBeenCalledOnce();
  });

  it('cancels a transient network retry for either the caller or the session', async () => {
    vi.useFakeTimers();
    fetched.mockRejectedValue(new TypeError('network offline'));
    const mine = new AbortController();
    const own = call(BASE, 'get', '/v1/auth/me', { signal: mine.signal });
    await vi.advanceTimersByTimeAsync(0);
    mine.abort();
    await expect(own).rejects.toMatchObject({ cancelled: true });
    expect(fetched).toHaveBeenCalledOnce();

    fetched.mockClear();
    const shared = call(BASE, 'get', '/v1/auth/me');
    await vi.advanceTimersByTimeAsync(0);
    cancelRequests();
    await expect(shared).rejects.toMatchObject({ cancelled: true });
    expect(fetched).toHaveBeenCalledOnce();
  });

  it('abandons work from a session that has ended', async () => {
    fetched.mockImplementation(silent);
    const pending = call(BASE, 'get', '/v1/auth/me');
    cancelRequests();
    await expect(pending).rejects.toMatchObject({ status: 0, cancelled: true });
  });
});

it('falls back to the status when a refusal is not JSON', async () => {
  expect(await refusal(new Response('<html>', { status: 502 }))).toBe(
    'The install refused that (502).',
  );
});
