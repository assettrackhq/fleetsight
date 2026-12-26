// A complete body is checked before any system handoff. Share promise settlement does not prove
// an external recipient finished reading, and a cancelled transfer must await every native append.
import { ApiError } from '@/api/client';
import { download } from '@/api/download';
import { readFailure } from '@/api/failure';
import type { MediaRow } from '@/api/schema';
import { createHandoffFile, HandoffError, handoffFile, removeHandoffFile } from './handoff';

const incomplete = () => new Error('The whole file did not arrive. Nothing was saved or shared.');
class LocalFileError extends Error {
  name = 'LocalFileError';
}

async function local<T>(operation: () => T | Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (reason) {
    throw new LocalFileError('The native file could not be prepared.', { cause: reason });
  }
}

export function createHandoffWriter(
  destination: ReturnType<typeof createHandoffFile>,
  wrap: <T>(operation: () => T | Promise<T>) => Promise<T>,
) {
  let pendingWrites = Promise.resolve();
  let acceptingBody = true;
  return {
    write: (bytes: Uint8Array) => {
      if (!acceptingBody) return;
      // Abort can reject receive's read before its already-delivered chunk callback has settled.
      const next = pendingWrites.then(() => {
        if (!acceptingBody) return;
        return wrap(() => destination.write(bytes, { append: true }));
      });
      pendingWrites = next.catch(() => {});
      return next;
    },
    close: () => {
      // Close synchronously before yielding: receive may leave a consumer alive whose later read
      // otherwise enqueues after this cleanup and recreates the deleted file.
      acceptingBody = false;
      return pendingWrites;
    },
  };
}

export async function prepareFile(
  base: string,
  file: MediaRow,
  signal?: AbortSignal,
  progress?: (received: number, total: number | null) => void,
  handoff?: () => void,
): Promise<number> {
  // A server-provided name can add a display extension, never a path or a whole name.
  const extension = file.fileName?.match(/\.[a-z0-9]{1,10}$/i)?.[0] ?? '';
  const destination = await local(() => createHandoffFile(extension));
  const writer = createHandoffWriter(destination, local);
  let handedOff = false;
  try {
    const result = await download(base, '/v1/media/{id}/file', {
      params: { id: file.id },
      query: { download: '1' },
      signal,
      progress,
      write: writer.write,
    });
    if (signal?.aborted) throw new ApiError(0, 'The request was cancelled.', true);
    if (
      result.received !== file.sizeBytes ||
      (await local(() => destination.size)) !== file.sizeBytes
    )
      throw incomplete();
    if (signal?.aborted) throw new ApiError(0, 'The request was cancelled.', true);
    handoff?.();
    await handoffFile(destination, file.contentType, file.fileName ?? undefined, signal);
    handedOff = true;
    return result.received;
  } finally {
    // An append may still be pending when receive rejects. It must finish before deletion so no
    // late completion can recreate a cancelled or partial file. A granted URI instead retains
    // its backing copy until the bounded retention expires.
    await writer.close();
    if (!handedOff) removeHandoffFile(destination);
  }
}

export const downloadFailure = (reason: unknown): string => {
  if (reason instanceof HandoffError) return `${reason.message} Nothing was saved or shared.`;
  if (reason instanceof ApiError && reason.status === 410) {
    return 'The install no longer keeps this file. Nothing was saved or shared.';
  }
  if (reason instanceof ApiError && reason.cancelled) {
    return 'Download cancelled. Nothing was saved or shared.';
  }
  if (reason instanceof LocalFileError) {
    return 'The file could not be written on this phone. Nothing was saved or shared.';
  }
  if (reason instanceof Error && reason.message === incomplete().message) {
    return reason.message;
  }
  return `${readFailure(reason)} Nothing was saved or shared.`;
};
