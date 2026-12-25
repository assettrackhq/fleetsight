import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LIMITS } from '@/config/limits';
import { cancelRequests, holdCookie } from './client';
import { download } from './download';

const BASE = 'https://fleet.example.com';
const fetched = vi.fn<typeof fetch>();
const stored: Uint8Array[] = [];
const write = (bytes: Uint8Array) => {
  stored.push(new Uint8Array(bytes));
};
const artifact = () => Buffer.concat(stored.map((part) => Buffer.from(part))).toString('utf8');

beforeEach(() => {
  vi.stubGlobal('fetch', fetched);
  holdCookie('fs_session=never-store-this-cookie');
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  fetched.mockReset();
  stored.length = 0;
  holdCookie(null);
  cancelRequests();
});

describe('raw media download', () => {
  it('streams 200 or 206 bytes past the JSON timeout with progress and no credential leakage', async () => {
    vi.useFakeTimers();
    const logging = vi.spyOn(console, 'log').mockImplementation(() => {});
    fetched.mockImplementation(
      () =>
        new Promise((resolve) =>
          setTimeout(() => {
            const body = new ReadableStream<Uint8Array>({
              start(controller) {
                controller.enqueue(new TextEncoder().encode('raw'));
                controller.enqueue(new TextEncoder().encode('clip'));
                controller.close();
              },
            });
            resolve(new Response(body, { status: 206, headers: { 'Content-Length': '7' } }));
          }, LIMITS.timeoutMs + 1),
        ),
    );
    const progress = vi.fn();
    const pending = download(BASE, '/v1/media/{id}/file', {
      params: { id: 'media-1' },
      write,
      progress,
    });
    await vi.advanceTimersByTimeAsync(LIMITS.timeoutMs + 1);
    await expect(pending).resolves.toEqual({ received: 7, total: 7 });
    expect(artifact()).toBe('rawclip');
    expect(progress.mock.calls).toEqual([
      [3, 7],
      [7, 7],
    ]);
    expect(fetched.mock.calls[0]?.[1]).toMatchObject({
      credentials: 'omit',
      headers: { Cookie: 'fs_session=never-store-this-cookie' },
    });
    expect(artifact()).not.toContain('never-store-this-cookie');
    expect(JSON.stringify(logging.mock.calls)).not.toContain('never-store-this-cookie');
    expect(logging).not.toHaveBeenCalled();
  });

  it('rejects an early end of a known-length body', async () => {
    fetched.mockResolvedValue(
      new Response('cut', { status: 200, headers: { 'Content-Length': '8' } }),
    );
    await expect(
      download(BASE, '/v1/media/{id}/file', { params: { id: 'media-1' }, write }),
    ).rejects.toThrow('The connection ended before the whole file arrived.');
  });

  it('cancels the body read without storing anything else', async () => {
    const owner = new AbortController();
    fetched.mockImplementation((_url, init) => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('first'));
          init?.signal?.addEventListener('abort', () => controller.error(new Error('aborted')));
        },
      });
      return Promise.resolve(new Response(body));
    });
    const pending = download(BASE, '/v1/media/{id}/file', {
      params: { id: 'media-1' },
      signal: owner.signal,
      write: (bytes) => {
        stored.push(bytes);
        owner.abort();
      },
    });
    await expect(pending).rejects.toMatchObject({ status: 0, cancelled: true });
    expect(artifact()).toBe('first');
    expect(JSON.stringify(stored)).not.toContain('never-store-this-cookie');
  });
});
