import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, cancelRequests, holdCookie } from '@/api/client';
import { download } from '@/api/download';
import { LIMITS } from '@/config/limits';
import { downloadFailure, prepareFile } from './file';
import { HandoffError } from './handoff';
import { LINKED_FILE, MEDIA_FILE } from './media.fixtures';
import { packageFailure, preparePackage } from './package';

const BASE = 'https://fleet.example.com';
const fetched = vi.fn<typeof fetch>();
const native = vi.hoisted(() => ({
  available: vi.fn<() => Promise<boolean>>(),
  create: vi.fn(),
  directoryCreate: vi.fn(),
  delete: vi.fn(),
  directories: new Set<string>(),
  files: new Map<string, Uint8Array>(),
  instances: [] as Array<{ uri: string; exists: boolean; size: number }>,
  share: vi.fn<(uri: string, options: object) => Promise<void>>(),
  write: vi.fn<(bytes: Uint8Array, options: object) => Promise<void>>(),
  wrote: vi.fn(),
}));

// These mocks name only APIs present in expo-file-system 58.0.16 and expo-sharing 58.0.24.
vi.mock('expo-file-system', () => {
  const uriFor = (...parts: unknown[]): string => {
    if (parts.length === 1 && typeof parts[0] === 'string') return parts[0];
    const base = parts[0] as { uri: string };
    return `${base.uri}/${parts.slice(1).join('/')}`;
  };

  class NativeFile {
    uri: string;

    constructor(...parts: unknown[]) {
      this.uri = uriFor(...parts);
      native.instances.push(this);
    }

    get name() {
      return this.uri.split('/').at(-1) ?? '';
    }

    get exists() {
      return native.files.has(this.uri);
    }

    get size() {
      return native.files.get(this.uri)?.byteLength ?? 0;
    }

    create(options: { overwrite: boolean; intermediates?: boolean }) {
      if (this.exists && !options.overwrite) throw new Error('already exists');
      const parent = this.uri.split('/').slice(0, -1).join('/');
      // A File.create default has no power to make its missing parent on either native platform.
      if (!options.intermediates && !native.directories.has(parent))
        throw new Error('missing parent');
      native.create(options);
      native.files.set(this.uri, new Uint8Array());
    }

    async write(bytes: Uint8Array, options: object) {
      await native.write(bytes, options);
      // Apply the append only when the native operation settles. Testing existence before it would
      // hide the late-file race where deletion wins before a delayed append resumes.
      const previous = (options as { append?: boolean }).append
        ? (native.files.get(this.uri) ?? new Uint8Array())
        : new Uint8Array();
      const written = new Uint8Array(previous.byteLength + bytes.byteLength);
      written.set(previous);
      written.set(bytes, previous.byteLength);
      native.files.set(this.uri, written);
      native.wrote();
    }

    textSync() {
      return new TextDecoder().decode(native.files.get(this.uri));
    }

    rename(newName: string) {
      const previous = this.uri;
      this.uri = `${previous.slice(0, previous.lastIndexOf('/') + 1)}${newName}`;
      const bytes = native.files.get(previous);
      if (bytes === undefined) throw new Error('file does not exist');
      native.files.delete(previous);
      native.files.set(this.uri, bytes);
    }

    writeSync(content: string) {
      native.files.set(this.uri, new TextEncoder().encode(content));
    }

    delete() {
      native.delete(this.uri);
      native.files.delete(this.uri);
    }
  }

  class NativeDirectory {
    uri: string;

    constructor(...parts: unknown[]) {
      this.uri = uriFor(...parts);
    }

    get exists() {
      return native.directories.has(this.uri);
    }

    create(options: { intermediates: boolean; idempotent: boolean }) {
      if (this.exists && !options.idempotent) throw new Error('already exists');
      native.directoryCreate(options);
      native.directories.add(this.uri);
    }

    list() {
      return [...native.files.keys()]
        .filter((uri) => uri.startsWith(`${this.uri}/`))
        .map((uri) => new NativeFile(uri));
    }
  }

  return {
    Directory: NativeDirectory,
    File: NativeFile,
    Paths: { cache: { uri: 'file:///cache' } },
  };
});
vi.mock('expo-sharing', () => ({ isAvailableAsync: native.available, shareAsync: native.share }));
vi.mock('@/api/download', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/download')>()),
  download: vi.fn(),
}));

// Server rendering needs no simulator or native module loader.
vi.hoisted(() => Object.assign(globalThis, { __DEV__: false }));

beforeEach(async () => {
  const actual = await vi.importActual<typeof import('@/api/download')>('@/api/download');
  vi.mocked(download).mockImplementation(actual.download);
  vi.stubGlobal('fetch', fetched);
  holdCookie('fs_session=not-for-a-file');
  native.available.mockResolvedValue(true);
  native.share.mockResolvedValue(undefined);
  native.write.mockImplementation(async () => {});
});

afterEach(() => {
  vi.useRealTimers();
  fetched.mockReset();
  vi.mocked(download).mockReset();
  native.available.mockReset();
  native.create.mockReset();
  native.directoryCreate.mockReset();
  native.delete.mockReset();
  native.share.mockReset();
  native.write.mockReset();
  native.wrote.mockReset();
  native.instances.length = 0;
  native.files.clear();
  native.directories.clear();
  vi.unstubAllGlobals();
  holdCookie(null);
  cancelRequests();
});

describe('media download preparation', () => {
  it('hands the whole story-sized file to the system without claiming or deleting its recipient copy', async () => {
    vi.useFakeTimers();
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
    expect(native.directoryCreate).toHaveBeenCalledWith({ intermediates: true, idempotent: true });
    expect(native.create).toHaveBeenCalledWith({ overwrite: false });
    expect(native.write).toHaveBeenCalledOnce();
    const [bytes, options] = native.write.mock.calls[0] ?? [];
    expect(new TextDecoder().decode(bytes)).toBe(content);
    expect(options).toEqual({ append: true });
    expect(native.available).toHaveBeenCalledOnce();
    expect(handoff).toHaveBeenCalledOnce();
    const uri = native.share.mock.calls[0]?.[0] ?? '';
    expect(native.share).toHaveBeenCalledWith(uri, {
      mimeType: 'video/mp4',
      dialogTitle: 'one.mp4',
    });
    // Android's shareAsync resolves from OnActivityResult, not external recipient completion. The
    // source therefore survives that callback and is reclaimed only by the retention lifecycle.
    expect(native.delete).not.toHaveBeenCalled();
    expect(native.files.get(uri)).toHaveLength(MEDIA_FILE.sizeBytes);
    await vi.advanceTimersByTimeAsync(LIMITS.shareFileRetentionMs - 1);
    expect(native.files.has(uri)).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(native.files.has(uri)).toBe(false);
    expect(native.delete).toHaveBeenCalledTimes(2);
    expect(native.delete).toHaveBeenCalledWith(uri);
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
    expect(native.files.size).toBe(0);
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
    expect(native.files.size).toBe(0);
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
    expect(native.files.size).toBe(0);
    expect(downloadFailure(new ApiError(0, '', true))).toBe(
      'Download cancelled. Nothing was saved or shared.',
    );
  });

  it('waits for a delayed native append before deleting a cancelled partial file', async () => {
    const owner = new AbortController();
    let release!: () => void;
    const written = new Promise<void>((resolve) => {
      release = resolve;
    });
    // This is the receive-cancellation race: a body chunk already delivered to the consumer is
    // still in the native append when its abort rejects the reader. Abort does not cancel that write.
    native.write.mockImplementation(async () => {
      owner.abort();
      await written;
    });
    fetched.mockResolvedValue(new Response('partial'));
    const pending = prepareFile(BASE, MEDIA_FILE, owner.signal);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(native.write).toHaveBeenCalledOnce();
    expect(native.delete).not.toHaveBeenCalled();
    release();
    await expect(pending).rejects.toMatchObject({ cancelled: true });
    expect(native.wrote).toHaveBeenCalledOnce();
    expect(native.delete).toHaveBeenCalledOnce();
    expect(native.files.size).toBe(0);
    expect(native.share).not.toHaveBeenCalled();
  });

  it('skips a queued append once cleanup closes the writer', async () => {
    const owner = new AbortController();
    let release!: () => void;
    const firstAppend = new Promise<void>((resolve) => {
      release = resolve;
    });
    native.write.mockReturnValue(firstAppend);
    vi.mocked(download).mockImplementation(async (_base, _path, options) => {
      // Both reads arrive while the writer is open; the second waits behind the first.
      void options.write?.(new TextEncoder().encode('first'));
      void options.write?.(new TextEncoder().encode('second'));
      owner.abort();
      throw new ApiError(0, 'The request was cancelled.', true);
    });
    const pending = prepareFile(BASE, MEDIA_FILE, owner.signal);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(native.write).toHaveBeenCalledOnce();
    expect(native.delete).not.toHaveBeenCalled();
    release();
    await expect(pending).rejects.toMatchObject({ cancelled: true });
    expect(native.write).toHaveBeenCalledOnce();
    expect(native.files.size).toBe(0);
    expect(native.share).not.toHaveBeenCalled();
  });

  it('rejects a detached body read delivered after cancellation cleanup', async () => {
    const owner = new AbortController();
    let lateWrite: ((bytes: Uint8Array) => void | Promise<void>) | undefined;
    vi.mocked(download).mockImplementation(async (_base, _path, options) => {
      lateWrite = options.write;
      // receive can reject without joining the body consumer it started.
      owner.abort();
      throw new ApiError(0, 'The request was cancelled.', true);
    });
    const pending = prepareFile(BASE, MEDIA_FILE, owner.signal);
    await expect(pending).rejects.toMatchObject({ cancelled: true });
    expect(native.files.size).toBe(0);
    expect(native.write).not.toHaveBeenCalled();
    // This read settles after the already-completed cleanup. The closed sink must never write it.
    await lateWrite?.(new TextEncoder().encode('late'));
    expect(lateWrite).toBeDefined();
    await expect(pending).rejects.toMatchObject({ cancelled: true });
    expect(native.write).not.toHaveBeenCalled();
    expect(native.files.size).toBe(0);
    expect(native.share).not.toHaveBeenCalled();
  });

  it('does not hand off when the platform share sheet is unavailable', async () => {
    native.available.mockResolvedValue(false);
    fetched.mockResolvedValue(new Response('x'.repeat(MEDIA_FILE.sizeBytes)));
    const reason = await prepareFile(BASE, MEDIA_FILE).catch((error: unknown) => error);
    expect(reason).toBeInstanceOf(HandoffError);
    expect(downloadFailure(reason)).toBe(
      'The system save or share sheet is unavailable. Nothing was saved or shared.',
    );
    expect(native.share).not.toHaveBeenCalled();
    expect(native.files.size).toBe(0);
  });

  it('cancels while sheet availability is pending instead of opening the sheet', async () => {
    const owner = new AbortController();
    let available!: () => void;
    native.available.mockReturnValue(
      new Promise<boolean>((resolve) => {
        available = () => resolve(true);
      }),
    );
    fetched.mockResolvedValue(new Response('x'.repeat(MEDIA_FILE.sizeBytes)));
    const pending = prepareFile(BASE, MEDIA_FILE, owner.signal);
    await vi.waitFor(() => expect(native.available).toHaveBeenCalledOnce());
    owner.abort();
    available();
    const reason = await pending.catch((error: unknown) => error);
    expect(reason).toBeInstanceOf(ApiError);
    expect(reason).toMatchObject({ cancelled: true });
    expect(downloadFailure(reason)).toBe('Download cancelled. Nothing was saved or shared.');
    expect(native.share).not.toHaveBeenCalled();
    expect(native.files.size).toBe(0);
  });

  it('reports and removes a rejected native sheet without claiming a transport failure', async () => {
    native.share.mockRejectedValue(new Error('The system sheet could not open.'));
    fetched.mockResolvedValue(new Response('x'.repeat(MEDIA_FILE.sizeBytes)));
    const reason = await prepareFile(BASE, MEDIA_FILE).catch((error: unknown) => error);
    expect(reason).toBeInstanceOf(HandoffError);
    expect(downloadFailure(reason)).toBe(
      'The system sheet could not open. Nothing was saved or shared.',
    );
    expect(downloadFailure(reason)).not.toContain('could not be reached');
    expect(native.share).toHaveBeenCalledOnce();
    expect(native.files.size).toBe(0);
  });

  it('reports a rejected native append as a local write failure and removes the file', async () => {
    fetched.mockResolvedValue(new Response('x'.repeat(MEDIA_FILE.sizeBytes)));
    native.write.mockRejectedValueOnce(new Error('disk full'));
    const rejection = await prepareFile(BASE, MEDIA_FILE).catch((reason: unknown) => reason);
    expect(rejection).toMatchObject({ name: 'LocalFileError' });
    expect(downloadFailure(rejection)).toBe(
      'The file could not be written on this phone. Nothing was saved or shared.',
    );
    expect(downloadFailure(rejection)).not.toContain('could not be reached');
    expect(native.share).not.toHaveBeenCalled();
    expect(native.files.size).toBe(0);
  });

  it('reclaims an expired retained copy from a previous process on the next download', async () => {
    vi.useFakeTimers();
    const directory = 'file:///cache/routly-shared';
    const expired = `${directory}/routly-media-${Date.now() - LIMITS.shareFileRetentionMs - 1}-1.mp4`;
    native.directories.add(directory);
    native.files.set(expired, new Uint8Array([1, 2, 3]));
    fetched.mockResolvedValue(new Response('x'.repeat(MEDIA_FILE.sizeBytes)));
    await prepareFile(BASE, MEDIA_FILE);
    expect(native.files.has(expired)).toBe(false);
    const retained = native.share.mock.calls[0]?.[0] ?? '';
    expect(retained).not.toBe(expired);
    expect(native.files.get(retained)).toHaveLength(MEDIA_FILE.sizeBytes);
  });
});

describe('evidence package download preparation', () => {
  it('gets the selected story with the session and hands its whole ZIP URI to the system', async () => {
    vi.useFakeTimers();
    const archive = 'PK\u0003\u0004Routly evidence package';
    const bytes = new TextEncoder().encode(archive);
    fetched.mockResolvedValue(
      new Response(archive, {
        status: 200,
        headers: { 'Content-Length': String(bytes.byteLength), 'Content-Type': 'application/zip' },
      }),
    );
    const progress = vi.fn();
    const handoff = vi.fn();
    await expect(
      preparePackage(BASE, 'media / camera:2', undefined, progress, handoff),
    ).resolves.toBe(bytes.byteLength);
    expect(String(fetched.mock.calls[0]?.[0])).toBe(
      `${BASE}/v1/media/${encodeURIComponent('media / camera:2')}/package`,
    );
    expect(fetched.mock.calls[0]?.[1]).toMatchObject({
      method: 'GET',
      credentials: 'omit',
      headers: { Cookie: 'fs_session=not-for-a-file' },
    });
    const uri = native.share.mock.calls[0]?.[0] ?? '';
    expect(uri.endsWith('.zip')).toBe(true);
    expect(native.share).toHaveBeenCalledWith(uri, {
      mimeType: 'application/zip',
      dialogTitle: 'Evidence package.zip',
    });
    expect(new TextDecoder().decode(native.files.get(uri))).toBe(archive);
    expect(native.delete).not.toHaveBeenCalled();
    expect(
      (native.share.mock.invocationCallOrder[0] ?? 0) > (handoff.mock.invocationCallOrder[0] ?? 0),
    ).toBe(true);
    expect(progress).toHaveBeenLastCalledWith(bytes.byteLength, bytes.byteLength);
  });

  it.each([401, 403, 404, 500])('removes the destination on a real %i refusal', async (status) => {
    fetched.mockResolvedValue(Response.json({ error: 'package refused' }, { status }));
    const reason = await preparePackage(BASE, LINKED_FILE.id).catch((error: unknown) => error);
    expect(reason).toMatchObject({ status });
    expect(packageFailure(reason)).toContain('Nothing was saved or shared.');
    expect(native.write).not.toHaveBeenCalled();
    expect(native.share).not.toHaveBeenCalled();
    expect(native.files.size).toBe(0);
  });

  it('never hands an empty 200 response to the system as an archive', async () => {
    fetched.mockResolvedValue(new Response('', { status: 200 }));
    const reason = await preparePackage(BASE, LINKED_FILE.id).catch((error: unknown) => error);
    expect(packageFailure(reason)).toBe(
      'The evidence package was empty. Nothing was saved or shared.',
    );
    expect(native.share).not.toHaveBeenCalled();
    expect(native.files.size).toBe(0);
  });

  it('removes a truncated archive and skips the system handoff', async () => {
    fetched.mockResolvedValue(
      new Response('PK\u0003\u0004short', {
        status: 200,
        headers: { 'Content-Length': '100' },
      }),
    );
    await expect(preparePackage(BASE, LINKED_FILE.id)).rejects.toThrow(
      'The connection ended before the whole file arrived.',
    );
    expect(native.share).not.toHaveBeenCalled();
    expect(native.files.size).toBe(0);
  });

  it('reports a rejected native sheet without retaining or claiming an external save', async () => {
    native.share.mockRejectedValue(new Error('The system sheet could not open.'));
    fetched.mockResolvedValue(new Response('PK\u0003\u0004complete'));
    const reason = await preparePackage(BASE, LINKED_FILE.id).catch((error: unknown) => error);
    expect(packageFailure(reason)).toBe(
      'The system sheet could not open. Nothing was saved or shared.',
    );
    expect(native.share).toHaveBeenCalledOnce();
    expect(native.files.size).toBe(0);
  });

  it('deletes a partial archive after the owner cancels and never opens the sheet', async () => {
    const owner = new AbortController();
    fetched.mockImplementation((_url, init) => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('PK\u0003\u0004partial'));
          init?.signal?.addEventListener('abort', () => controller.error(new Error('aborted')));
        },
      });
      return Promise.resolve(new Response(body));
    });
    const pending = preparePackage(BASE, LINKED_FILE.id, owner.signal, () => owner.abort());
    await expect(pending).rejects.toMatchObject({ cancelled: true });
    expect(native.share).not.toHaveBeenCalled();
    expect(native.files.size).toBe(0);
    expect(packageFailure(new ApiError(0, '', true))).toBe(
      'Download cancelled. Nothing was saved or shared.',
    );
  });

  it('removes an archive whose native append fails', async () => {
    native.write.mockRejectedValueOnce(new Error('disk full'));
    fetched.mockResolvedValue(new Response('PK\u0003\u0004complete'));
    const reason = await preparePackage(BASE, LINKED_FILE.id).catch((error: unknown) => error);
    expect(packageFailure(reason)).toBe(
      'The archive could not be written on this phone. Nothing was saved or shared.',
    );
    expect(native.share).not.toHaveBeenCalled();
    expect(native.files.size).toBe(0);
  });
});
