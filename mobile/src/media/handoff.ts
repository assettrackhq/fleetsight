// Only this app-created namespace is reclaimed. The callback does not establish recipient
// completion, so a granted URI keeps its backing file until the bounded retention expires.
import { Directory, File, Paths } from 'expo-file-system';
import { isAvailableAsync, shareAsync } from 'expo-sharing';
import { ApiError } from '@/api/client';
import { LIMITS } from '@/config/limits';

const namespace = 'routly-shared';
const extensionPattern = /^\.[a-z0-9]{1,10}$/i;
// Keep reclaiming the original media prefix while new callers use the extension-neutral name.
const timestampPattern = /^routly-(?:media-)?(\d+)-\d+(?:\.[a-z0-9]{1,10})?$/i;
const expirySuffix = '.expiry';
// Android timers use a signed 32-bit delay. This is a platform ceiling, not a product retention.
const timerLimitMs = 2_147_483_647;
const disposals = new Map<string, ReturnType<typeof setTimeout>>();
const activeFiles = new Set<string>();
const memoryExpiries = new Map<string, number>();
let sequence = 0;

const cacheDirectory = () => new Directory(Paths.cache, namespace);
const expiryFile = (destination: File) => new File(`${destination.uri}${expirySuffix}`);

/** A local system-sheet or cache-handoff failure, not evidence of a transport failure. */
export class HandoffError extends Error {
  name = 'HandoffError';
}

export function removeHandoffFile(destination: File): void {
  activeFiles.delete(destination.uri);
  const disposal = disposals.get(destination.uri);
  if (disposal !== undefined) clearTimeout(disposal);
  disposals.delete(destination.uri);
  memoryExpiries.delete(destination.uri);
  try {
    if (destination.exists) destination.delete();
    const expiry = expiryFile(destination);
    if (expiry.exists) expiry.delete();
    const pending = new File(`${destination.uri}${expirySuffix}.pending`);
    if (pending.exists) pending.delete();
  } catch {
    // The caller's original transport or handoff error takes precedence over best-effort cleanup.
  }
}

// A present unreadable, blank, malformed or non-positive record never means already expired.
function readExpiry(destination: File): number | null | undefined {
  const expiry = expiryFile(destination);
  if (!expiry.exists) return undefined;
  try {
    const text = expiry.textSync().trim();
    if (text === '') return null;
    const value = Number(text);
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

function scheduleExpiry(destination: File, expiresAt: number): void {
  // Wall-clock adjustments cannot extend an already scheduled retention. Expo runs on Hermes, which
  // provides the monotonic performance clock used here; the sidecar uses wall time for restarts.
  const deadline = performance.now() + Math.max(0, expiresAt - Date.now());
  const rearm = () => {
    const remaining = deadline - performance.now();
    if (!(remaining > 0)) {
      removeHandoffFile(destination);
      return;
    }
    const previous = disposals.get(destination.uri);
    if (previous !== undefined) clearTimeout(previous);
    const timer = setTimeout(
      () => {
        disposals.delete(destination.uri);
        if (deadline <= performance.now()) removeHandoffFile(destination);
        else rearm();
      },
      Math.min(remaining, timerLimitMs),
    );
    disposals.set(destination.uri, timer);
  };
  rearm();
}

/** Reclaims only our own timestamped files, whatever their validated extension may be. */
export function pruneHandoffFiles(now = Date.now()): void {
  const directory = cacheDirectory();
  if (!directory.exists) return;
  for (const entry of directory.list()) {
    if (!(entry instanceof File) || activeFiles.has(entry.uri)) continue;
    if (entry.name.endsWith(expirySuffix)) {
      const sourceName = entry.name.slice(0, -expirySuffix.length);
      const source = new File(directory, sourceName);
      if (timestampPattern.test(sourceName) && !source.exists) removeHandoffFile(source);
      continue;
    }
    if (entry.name.endsWith(`${expirySuffix}.pending`)) {
      const sourceName = entry.name.slice(0, -`${expirySuffix}.pending`.length);
      // Publication may leave an incomplete private temporary, never a completed expiry record.
      // Reclaim it only when its app-owned source is gone; a concurrent share is not interrupted.
      const source = new File(directory, sourceName);
      if (timestampPattern.test(sourceName) && !source.exists && !activeFiles.has(source.uri)) {
        try {
          entry.delete();
        } catch {
          // The next use can retry this best-effort cache cleanup.
        }
      }
      continue;
    }
    const record = readExpiry(entry);
    const expiresAt = record ?? memoryExpiries.get(entry.uri);
    if (record !== undefined || expiresAt !== undefined) {
      if (expiresAt !== undefined && expiresAt !== null && expiresAt <= now) {
        removeHandoffFile(entry);
      }
      continue;
    }
    // Files from before expiry records retain the original suffix-independent cleanup.
    const createdAt = Number(entry.name.match(timestampPattern)?.[1]);
    if (createdAt > 0 && createdAt + LIMITS.shareFileRetentionMs <= now) {
      removeHandoffFile(entry);
    }
  }
}

/** Creates an empty destination in a namespace that may be cold or concurrently recreated. */
export function createHandoffFile(extension: string): File {
  if (extension !== '' && !extensionPattern.test(extension)) {
    throw new Error('The handoff extension must be a dot and up to ten alphanumeric characters.');
  }
  pruneHandoffFiles();
  const directory = cacheDirectory();
  directory.create({ intermediates: true, idempotent: true });
  sequence = (sequence + 1) % Number.MAX_SAFE_INTEGER;
  const destination = new File(directory, `routly-${Date.now()}-${sequence}${extension}`);
  activeFiles.add(destination.uri);
  destination.create({ overwrite: false });
  return destination;
}

export async function handoffFile(
  destination: File,
  mimeType?: string,
  dialogTitle?: string,
  signal?: AbortSignal,
): Promise<void> {
  try {
    if (!(await isAvailableAsync())) {
      throw new HandoffError('The system save or share sheet is unavailable.');
    }
    if (signal?.aborted) throw new ApiError(0, 'The request was cancelled.', true);
    await shareAsync(destination.uri, { mimeType, dialogTitle });
  } catch (reason) {
    activeFiles.delete(destination.uri);
    if (reason instanceof HandoffError || reason instanceof ApiError) throw reason;
    throw new HandoffError(
      reason instanceof Error && reason.message !== ''
        ? reason.message
        : 'The system save or share sheet did not complete its handoff.',
    );
  }
  const expiresAt = Date.now() + LIMITS.shareFileRetentionMs;
  activeFiles.delete(destination.uri);
  // The memory expiry is authoritative too: a cache bookkeeping failure cannot erode retention.
  memoryExpiries.set(destination.uri, expiresAt);
  try {
    // Publish the whole positive expiry by renaming a temporary file. An interrupted write cannot
    // turn the shared source into an immediately expired file, and the granted URI never changes.
    const pending = new File(`${destination.uri}${expirySuffix}.pending`);
    pending.writeSync(String(expiresAt));
    pending.rename(expiryFile(destination).name);
    memoryExpiries.delete(destination.uri);
  } catch {
    // shareAsync already settled. Keep the URI-backed file rather than deleting it and claiming
    // no handoff occurred; cache accounting is best effort after that point.
  }
  // Android resolves from OnActivityResult after granting content-URI access, not after the
  // recipient consumes it. Full configured retention starts only after that handoff settles.
  scheduleExpiry(destination, expiresAt);
}
