import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, cancelRequests, holdCookie } from '@/api/client';
import { downloadFailure, prepareFile } from './file';
import { MEDIA_FILE } from './media.fixtures';

const BASE = 'https://fleet.example.com';
const fetched = vi.fn<typeof fetch>();

// Server rendering needs no simulator or native module loader.
vi.hoisted(() => Object.assign(globalThis, { __DEV__: false }));

beforeEach(() => {
  vi.stubGlobal('fetch', fetched);
  holdCookie('fs_session=not-for-a-file');
});
afterEach(() => {
  fetched.mockReset();
  vi.unstubAllGlobals();
  holdCookie(null);
  cancelRequests();
});

describe('media download preparation', () => {
  it('uses the typed attachment query and finishes only after the whole story-sized body', async () => {
    const content = 'x'.repeat(MEDIA_FILE.sizeBytes);
    fetched.mockResolvedValue(
      new Response(content, {
        status: 200,
        headers: { 'Content-Length': String(MEDIA_FILE.sizeBytes) },
      }),
    );
    const progress = vi.fn();
    await expect(prepareFile(BASE, MEDIA_FILE, undefined, progress)).resolves.toEqual({
      received: MEDIA_FILE.sizeBytes,
      total: MEDIA_FILE.sizeBytes,
    });
    expect(fetched).toHaveBeenCalledOnce();
    expect(String(fetched.mock.calls[0]?.[0])).toBe(
      `${BASE}/v1/media/${MEDIA_FILE.id}/file?download=1`,
    );
    expect(progress).toHaveBeenLastCalledWith(MEDIA_FILE.sizeBytes, MEDIA_FILE.sizeBytes);
  });

  it('rejects a body that is shorter than the story says without a prepared result', async () => {
    fetched.mockResolvedValue(new Response('short', { status: 200 }));
    await expect(prepareFile(BASE, MEDIA_FILE)).rejects.toThrow(
      'The whole file did not arrive. Nothing was saved or shared.',
    );
  });

  it('maps an actual 410 to gone and never to a codec claim', async () => {
    fetched.mockResolvedValue(Response.json({ error: 'retention removed it' }, { status: 410 }));
    const reason = await prepareFile(BASE, MEDIA_FILE).catch((error: unknown) => error);
    expect(reason).toBeInstanceOf(ApiError);
    expect(reason).toMatchObject({ status: 410 });
    expect(downloadFailure(reason)).toBe(
      'The install no longer keeps this file. Nothing was saved or shared.',
    );
  });

  it('does not produce a completed preparation when the owner cancels', async () => {
    const owner = new AbortController();
    fetched.mockImplementation((_url, init) => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('partial'));
          init?.signal?.addEventListener('abort', () => controller.error(new Error('aborted')));
        },
      });
      return Promise.resolve(new Response(body));
    });
    const pending = prepareFile(BASE, MEDIA_FILE, owner.signal, () => owner.abort());
    await expect(pending).rejects.toMatchObject({ cancelled: true });
    expect(downloadFailure(new ApiError(0, '', true))).toBe(
      'Download cancelled. Nothing was saved or shared.',
    );
  });
});
