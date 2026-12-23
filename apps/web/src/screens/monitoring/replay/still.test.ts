import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { onSessionLost } from '@/api/session';
import { m } from '@/paraglide/messages.js';
import { askFrame } from './still';

const AT = Date.parse('2026-03-18T12:00:00.000Z');

afterEach(() => vi.unstubAllGlobals());

it('asks for a still through the API client with credentials, zone and a deadline signal', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(new Uint8Array([0xff]), { status: 200 })),
  );
  const asking = new AbortController();
  await askFrame('v1', { at: AT, channel: 2 }, asking.signal);
  const [url, init] = vi.mocked(fetch).mock.calls[0] ?? [];
  expect(url).toBe('/v1/vehicles/v1/frame?channel=2&at=2026-03-18T12%3A00%3A00.000Z');
  expect(init?.credentials).toBe('same-origin');
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  expect(new Headers(init?.headers).get('x-time-zone')).toBe(zone);
  expect(init?.signal).toBeInstanceOf(AbortSignal);
});

it('takes a 401 on the frame request as a lost session', async () => {
  const lost = vi.fn();
  const off = onSessionLost(lost);
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ error: 'sign in' }), { status: 401 })),
  );
  await expect(askFrame('v1', { at: AT, channel: 1 })).rejects.toThrow('sign in');
  expect(lost).toHaveBeenCalledTimes(1);
  off();
});

it('cancels the frame request when the gallery stops asking', async () => {
  let sent: AbortSignal | undefined;
  vi.stubGlobal(
    'fetch',
    vi.fn((_url: string, init?: RequestInit) => {
      sent = init?.signal ?? undefined;
      return new Promise<Response>(() => {});
    }),
  );
  const asking = new AbortController();
  const answer = askFrame('v1', { at: AT, channel: 1 }, asking.signal);
  expect(sent?.aborted).toBe(false);
  const failed = expect(answer).rejects.toThrow(m.common_error_unreachable());
  asking.abort();
  expect(sent?.aborted).toBe(true);
  await failed;
});

it('gallery.tsx never calls fetch itself', () => {
  const gallery = readFileSync(join(import.meta.dirname, 'gallery.tsx'), 'utf8');
  expect(gallery).not.toMatch(/\bfetch\s*\(/);
});
