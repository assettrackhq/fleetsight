// Bytes stay in a uniquely named cache file until the complete body has been checked. The system
// share promise settles on dismissal, including cancellation, so it never proves an external save.
import { File, Paths } from 'expo-file-system';
import { isAvailableAsync, shareAsync } from 'expo-sharing';
import { ApiError } from '@/api/client';
import { download } from '@/api/download';
import { readFailure } from '@/api/failure';
import type { MediaRow } from '@/api/schema';

let destinationSequence = 0;

const incomplete = () => new Error('The whole file did not arrive. Nothing was saved or shared.');

function destinationName(file: MediaRow): string {
  // A server-provided name can add a display extension, but can never choose a path or a whole name.
  const tail = file.fileName?.match(/\.[a-z0-9]{1,10}$/i)?.[0] ?? '';
  destinationSequence = (destinationSequence + 1) % Number.MAX_SAFE_INTEGER;
  return `routly-media-${Date.now()}-${destinationSequence}${tail}`;
}

const remove = (destination: File): void => {
  try {
    if (destination.exists) destination.delete();
  } catch {
    // The original transport or handoff error is more useful than a best-effort cache cleanup error.
  }
};

export async function prepareFile(
  base: string,
  file: MediaRow,
  signal?: AbortSignal,
  progress?: (received: number, total: number | null) => void,
  handoff?: () => void,
): Promise<number> {
  const destination = new File(Paths.cache, destinationName(file));
  try {
    destination.create({ overwrite: false });
    const result = await download(base, '/v1/media/{id}/file', {
      params: { id: file.id },
      query: { download: '1' },
      signal,
      progress,
      write: async (bytes) => {
        // No abort signal reaches File.write itself; an in-flight chunk may finish, then receive()
        // rejects and this attempt deletes its temporary file before any handoff can occur.
        await destination.write(bytes, { append: true });
      },
    });
    if (signal?.aborted) throw new ApiError(0, 'The request was cancelled.', true);
    if (result.received !== file.sizeBytes || destination.size !== file.sizeBytes)
      throw incomplete();
    if (!(await isAvailableAsync())) {
      throw new Error('The system save or share sheet is unavailable.');
    }
    if (signal?.aborted) throw new ApiError(0, 'The request was cancelled.', true);
    handoff?.();
    await shareAsync(destination.uri, {
      mimeType: file.contentType,
      dialogTitle: file.fileName ?? undefined,
    });
    return result.received;
  } finally {
    // Expo resolves sharing only when its sheet closes, so every platform is done with these bytes.
    remove(destination);
  }
}

export const downloadFailure = (reason: unknown): string => {
  if (reason instanceof ApiError && reason.status === 410) {
    return 'The install no longer keeps this file. Nothing was saved or shared.';
  }
  if (reason instanceof ApiError && reason.cancelled) {
    return 'Download cancelled. Nothing was saved or shared.';
  }
  if (reason instanceof Error && reason.message === incomplete().message) {
    return reason.message;
  }
  return `${readFailure(reason)} Nothing was saved or shared.`;
};
