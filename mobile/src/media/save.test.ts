import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, cancelRequests, holdCookie } from '@/api/client';
import { downloadFailure, prepareFile } from './file';
import { MEDIA_FILE } from './media.fixtures';

const BASE = 'https://fleet.example.com';
const fetched = vi.fn<typeof fetch>();
const native = vi.hoisted(() => ({
  available: vi.fn<() => Promise<boolean>>(),
  create: vi.fn(),
  delete: vi.fn(),
  instances: [] as Array<{
    uri: string;
    exists: boolean;
    size: number;
  }>,
  share: vi.fn<(uri: string, options: object) => Promise<void>>(),
  write: vi.fn<(bytes: Uint8Array, options: object) => Promise<void>>(),
}));

// These mocks name only APIs present in expo-file-system 58.0.16 and expo-sharing 58.0.24.
vi.mock('expo-file-system', () => ({
  File: class {
    uri: string;
    exists = false;
    size = 0;

    constructor(...parts: unknown[]) {
      this.uri = `file:///cache/${String(parts[1])}`;
      native.instances.push(this);
    }

    create(options: object) {
      native.create(options);
      this.exists = true;
    }

    async write(bytes: Uint8Array, options: object) {
      await native.write(bytes, options);
      this.size += bytes.byteLength;
    }

    delete() {
      native.delete();
      this.exists = false;
      this.size = 0;
    }
  },
  Paths: { cache: { uri: 'file:///cache' } },
}));
vi.mock('expo-sharing', () => ({ isAvailableAsync: native.available, shareAsync: native.share }));

// Server rendering needs no simulator or native module loader.
vi.hoisted(() => Object.assign(globalThis, { __DEV__: false }));

beforeEach(() => {
  vi.stubGlobal('fetch', fetched);
  holdCookie('fs_session=not-for-a-file');
  native.available.mockResolvedValue(true);
  native.share.mockResolvedValue(undefined);
  native.write.mockImplementation(async () => {});
});

afterEach(() => {
  fetched.mockReset();
  native.available.mockReset();
  native.create.mockReset();
  native.delete.mockReset();
  native.share.mockReset();
  native.write.mockReset();
  native.instances.length = 0;
  vi.unstubAllGlobals();
  holdCookie(null);
  cancelRequests();
});

describe('media download preparation', () => {
  it('writes and shares only the whole authenticated story-sized file, then removes the cache copy', async () => {
    const content = 'x'.repeat(MEDIA_FILE.sizeBytes);
    fetched.mockResolvedValue(
      new Response(content, {
        status: 200,
        headers: { 'Content-Length': String(MEDIA_FILE.sizeBytes) },
      }),
    );
    const progress = vi.fn();
    const handoff = vi.fn();
    await expect(prepareFile(BASE, MEDIA_FILE, undefined, progress, handoff)).resolves.toBe(
      MEDIA_FILE.sizeBytes,
    );
    expect(fetched).toHaveBeenCalledOnce();
    expect(String(fetched.mock.calls[0]?.[0])).toBe(
      `${BASE}/v1/media/${MEDIA_FILE.id}/file?download=1`,
    );
    expect(fetched.mock.calls[0]?.[1]?.headers).toMatchObject({
      Cookie: 'fs_session=not-for-a-file',
    });
    expect(native.create).toHaveBeenCalledWith({ overwrite: false });
    expect(native.write).toHaveBeenCalledOnce();
    const [bytes, options] = native.write.mock.calls[0] ?? [];
    expect(new TextDecoder().decode(bytes)).toBe(content);
    expect(options).toEqual({ append: true });
    expect(native.available).toHaveBeenCalledOnce();
    expect(handoff).toHaveBeenCalledOnce();
    expect(native.share).toHaveBeenCalledWith(native.instances[0]?.uri, {
      mimeType: 'video/mp4',
      dialogTitle: 'one.mp4',
    });
    expect(native.delete).toHaveBeenCalledOnce();
    expect(
      (native.share.mock.invocationCallOrder[0] ?? 0) > (handoff.mock.invocationCallOrder[0] ?? 0),
    ).toBe(true);
    expect(progress).toHaveBeenLastCalledWith(MEDIA_FILE.sizeBytes, MEDIA_FILE.sizeBytes);
  });

  it('deletes a short body and never asks the system to share it', async () => {
    fetched.mockResolvedValue(new Response('short', { status: 200 }));
    const reason = await prepareFile(BASE, MEDIA_FILE).catch((error: unknown) => error);
    expect(reason).toBeInstanceOf(Error);
    expect(downloadFailure(reason)).toBe(
      'The whole file did not arrive. Nothing was saved or shared.',
    );
    expect(native.write).toHaveBeenCalledOnce();
    expect(native.share).not.toHaveBeenCalled();
    expect(native.delete).toHaveBeenCalledOnce();
  });

  it('maps an actual 410 to gone and leaves no file or handoff', async () => {
    fetched.mockResolvedValue(Response.json({ error: 'retention removed it' }, { status: 410 }));
    const reason = await prepareFile(BASE, MEDIA_FILE).catch((error: unknown) => error);
    expect(reason).toBeInstanceOf(ApiError);
    expect(reason).toMatchObject({ status: 410 });
    expect(downloadFailure(reason)).toBe(
      'The install no longer keeps this file. Nothing was saved or shared.',
    );
    expect(native.write).not.toHaveBeenCalled();
    expect(native.share).not.toHaveBeenCalled();
    expect(native.delete).toHaveBeenCalledOnce();
  });

  it('deletes written chunks and skips the handoff when the owner cancels', async () => {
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
    expect(native.write).toHaveBeenCalledOnce();
    expect(native.share).not.toHaveBeenCalled();
    expect(native.delete).toHaveBeenCalledOnce();
    expect(downloadFailure(new ApiError(0, '', true))).toBe(
      'Download cancelled. Nothing was saved or shared.',
    );
  });

  it('does not hand off when the platform share sheet is unavailable', async () => {
    native.available.mockResolvedValue(false);
    fetched.mockResolvedValue(new Response('x'.repeat(MEDIA_FILE.sizeBytes)));
    await expect(prepareFile(BASE, MEDIA_FILE)).rejects.toThrow(
      'The system save or share sheet is unavailable.',
    );
    expect(native.share).not.toHaveBeenCalled();
    expect(native.delete).toHaveBeenCalledOnce();
  });

  it('deletes the completed cache file when the native handoff rejects', async () => {
    native.share.mockRejectedValue(new Error('The system sheet could not open.'));
    fetched.mockResolvedValue(new Response('x'.repeat(MEDIA_FILE.sizeBytes)));
    await expect(prepareFile(BASE, MEDIA_FILE)).rejects.toThrow('The system sheet could not open.');
    expect(native.share).toHaveBeenCalledOnce();
    expect(native.delete).toHaveBeenCalledOnce();
  });
});
