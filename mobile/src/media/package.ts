// The package route already returns the complete story archive. Native sheet settlement is only a
// handoff, never evidence that another application saved or shared that archive.
import { ApiError } from '@/api/client';
import { download } from '@/api/download';
import { downloadFailure } from './file';
import { createHandoffFile, handoffFile, removeHandoffFile } from './handoff';

const empty = () => new Error('The evidence package was empty. Nothing was saved or shared.');
class PackageFileError extends Error {
  name = 'PackageFileError';
}

async function local<T>(operation: () => T | Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (reason) {
    throw new PackageFileError('The native archive could not be prepared.', { cause: reason });
  }
}

export async function preparePackage(
  base: string,
  id: string,
  signal?: AbortSignal,
  progress?: (received: number, total: number | null) => void,
  handoff?: () => void,
): Promise<number> {
  const destination = await local(() => createHandoffFile('.zip'));
  let pendingWrites = Promise.resolve();
  let handedOff = false;
  let acceptingBody = true;
  try {
    const result = await download(base, '/v1/media/{id}/package', {
      params: { id },
      signal,
      progress,
      write: (bytes) => {
        if (!acceptingBody) return;
        const next = pendingWrites.then(() => {
          if (!acceptingBody) return;
          return local(() => destination.write(bytes, { append: true }));
        });
        pendingWrites = next.catch(() => {});
        return next;
      },
    });
    if (signal?.aborted) throw new ApiError(0, 'The request was cancelled.', true);
    if (result.received === 0) throw empty();
    if ((await local(() => destination.size)) !== result.received) {
      throw new Error('The whole file did not arrive. Nothing was saved or shared.');
    }
    if (signal?.aborted) throw new ApiError(0, 'The request was cancelled.', true);
    handoff?.();
    await handoffFile(destination, 'application/zip', 'Evidence package.zip', signal);
    handedOff = true;
    return result.received;
  } finally {
    acceptingBody = false;
    // A body read can reject while its native append is still pending. Join it before removing a
    // partial archive; a settled handoff instead retains the granted URI for its normal retention.
    await pendingWrites;
    if (!handedOff) removeHandoffFile(destination);
  }
}

export const packageFailure = (reason: unknown): string => {
  if (reason instanceof PackageFileError) {
    return 'The archive could not be written on this phone. Nothing was saved or shared.';
  }
  if (reason instanceof Error && reason.message === empty().message) return reason.message;
  return downloadFailure(reason);
};
