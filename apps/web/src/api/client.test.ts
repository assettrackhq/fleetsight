import { afterEach, expect, it, vi } from 'vitest';
import { m } from '@/paraglide/messages.js';
import { api } from './client';
import { REQUEST_DEADLINE_MS } from './deadline';
import { onSessionLost } from './session';

const answer = (status: number, body: unknown) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(body), { status })),
  );

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('gives up on a request that never settles and says it cannot reach the server', async () => {
  vi.useFakeTimers();
  vi.stubGlobal(
    'fetch',
    vi.fn(() => new Promise<Response>(() => {})),
  );
  const failed = expect(api.get('/vehicles')).rejects.toThrow(m.common_error_unreachable());
  await vi.advanceTimersByTimeAsync(REQUEST_DEADLINE_MS);
  await failed;
  expect(vi.mocked(fetch).mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
});

it('turns a failed fetch into the sentence the console shows instead of browser text', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    }),
  );
  await expect(api.get('/vehicles')).rejects.toThrow(m.common_error_unreachable());
});

it('reports a lost session when a call outside the sign-in routes answers 401', async () => {
  const lost = vi.fn();
  const off = onSessionLost(lost);
  answer(401, { error: 'sign in' });
  await expect(api.get('/vehicles')).rejects.toThrow('sign in');
  expect(lost).toHaveBeenCalledTimes(1);
  off();
});

it('leaves a 401 that means a wrong password to the screen that asked', async () => {
  const lost = vi.fn();
  const off = onSessionLost(lost);
  answer(401, { error: 'wrong password' });
  await expect(api.post('/auth/password', { current: 'x', next: 'y' })).rejects.toThrow();
  await expect(api.post('/auth/sign-in', {})).rejects.toThrow();
  await expect(api.post('/share/abc/open', {})).rejects.toThrow();
  expect(lost).not.toHaveBeenCalled();
  off();
});

it('does not report a session lost for other failures', async () => {
  const lost = vi.fn();
  const off = onSessionLost(lost);
  answer(502, { error: 'bad gateway' });
  await expect(api.get('/vehicles')).rejects.toThrow('bad gateway');
  expect(lost).not.toHaveBeenCalled();
  off();
});

it("names the browser's time zone on every call, sign-in and uploads included", async () => {
  answer(200, {});
  await api.get('/events');
  await api.post('/auth/sign-in', { email: 'a@example.com' });
  await api.upload('/tacho/files', new Blob(['x']));
  const sent = vi.mocked(fetch).mock.calls.map(([, init]) => new Headers(init?.headers));
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  expect(sent.map((h) => h.get('x-time-zone'))).toEqual([zone, zone, zone]);
  expect(sent.map((h) => h.get('content-type'))).toEqual([
    null,
    'application/json',
    'application/octet-stream',
  ]);
});
