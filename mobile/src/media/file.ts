// A complete body is checked before any system handoff. Share promise settlement does not prove
// an external recipient finished reading, and a cancelled transfer must await every native append.
import { Directory, File, Paths } from 'expo-file-system';
import { isAvailableAsync, shareAsync } from 'expo-sharing';
import { ApiError } from '@/api/client';
import { download } from '@/api/download';
import { readFailure } from '@/api/failure';
import type { MediaRow } from '@/api/schema';
import { LIMITS } from '@/config/limits';

let destinationSequence = 0;
const namespace = 'routly-shared';
const destinationPattern = /^routly-media-(\d+)-\d+(?:\.[a-z0-9]{1,10})?$/i;
const disposals = new Map<string, ReturnType<typeof setTimeout>>();

const incomplete = () => new Error('The whole file did not arrive. Nothing was saved or shared.');

function destinationName(file: MediaRow): string {
  // A server-provided name can add a display extension, but can never choose a path or a whole name.
  const tail = file.fileName?.match(/\.[a-z0-9]{1,10}$/i)?.[0] ?? '';
  destinationSequence = (destinationSequence + 1) % Number.MAX_SAFE_INTEGER;
  return `routly-media-${Date.now()}-${destinationSequence}${tail}`;
}

const cacheDirectory = () => new Directory(Paths.cache, namespace);

function remove(destination: File): void {
  const disposal = disposals.get(destination.uri);
  if (disposal !== undefined) clearTimeout(disposal);
  disposals.delete(destination.uri);
  try {
    if (destination.exists) destination.delete();
  } catch {
    // The original transport or handoff error is more useful than a best-effort cache cleanup error.
  }
}

/** Reclaims copies left by a previous process, without touching any other cache namespace. */
export function pruneSharedCopies(now = Date.now()): void {
  const directory = cacheDirectory();
  if (!directory.exists) return;
  for (const entry of directory.list()) {
    if (!(entry instanceof File)) continue;
    const createdAt = Number(entry.name.match(destinationPattern)?.[1]);
    if (createdAt > 0 && createdAt + LIMITS.shareFileRetentionMs <= now) remove(entry);
  }
}

function retainSharedCopy(destination: File): void {
  const name = destination.name.match(destinationPattern);
  const createdAt = Number(name?.[1]);
  const delay = Math.max(0, createdAt + LIMITS.shareFileRetentionMs - Date.now());
  // Android resolves from OnActivityResult after granting content-URI access, not after the chosen
  // recipient has consumed it. Retain this cache copy after the callback; its expiry makes no claim
  // about when, or whether, a recipient finished. A terminated process is reclaimed on next use.
  const timer = setTimeout(() => remove(destination), delay);
  disposals.set(destination.uri, timer);
}

export async function prepareFile(
  base: string,
  file: MediaRow,
  signal?: AbortSignal,
  progress?: (received: number, total: number | null) => void,
  handoff?: () => void,
): Promise<number> {
  pruneSharedCopies();
  const destination = new File(cacheDirectory(), destinationName(file));
  let pendingWrites = Promise.resolve();
  let handedOff = false;
  try {
    destination.create({ overwrite: false });
    const result = await download(base, '/v1/media/{id}/file', {
      params: { id: file.id },
      query: { download: '1' },
      signal,
      progress,
      write: (bytes) => {
        // Abort can reject receive's read before its already-delivered chunk callback has settled.
        const next = pendingWrites.then(() => destination.write(bytes, { append: true }));
        pendingWrites = next.catch(() => {});
        return next;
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
    handedOff = true;
    retainSharedCopy(destination);
    return result.received;
  } finally {
    // A native append may still be pending when receive rejects. It must finish before deletion so
    // no late completion can recreate a cancelled or partial file. A granted URI instead retains
    // its backing copy until the bounded retention expires.
    await pendingWrites;
    if (!handedOff) remove(destination);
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
