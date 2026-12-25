// No path is built from untrusted metadata. The approved transport can keep only a volatile copy:
// it has no persistent file destination or byte-share provider, so preparation is never called saved.
import { ApiError } from '@/api/client';
import { type Downloaded, download } from '@/api/download';
import { readFailure } from '@/api/failure';
import type { MediaRow } from '@/api/schema';

export async function prepareFile(
  base: string,
  file: MediaRow,
  signal?: AbortSignal,
  progress?: (received: number, total: number | null) => void,
): Promise<Downloaded> {
  const result = await download(base, '/v1/media/{id}/file', {
    params: { id: file.id },
    query: { download: '1' },
    signal,
    progress,
    write: () => {},
  });
  if (result.received !== file.sizeBytes) {
    throw new Error('The whole file did not arrive. Nothing was saved or shared.');
  }
  return result;
}

export const downloadFailure = (reason: unknown): string => {
  if (reason instanceof ApiError && reason.status === 410) {
    return 'The install no longer keeps this file. Nothing was saved or shared.';
  }
  if (reason instanceof ApiError && reason.cancelled) {
    return 'Download cancelled. Nothing was saved or shared.';
  }
  if (
    reason instanceof Error &&
    reason.message === 'The whole file did not arrive. Nothing was saved or shared.'
  ) {
    return reason.message;
  }
  return `${readFailure(reason)} Nothing was saved or shared.`;
};
