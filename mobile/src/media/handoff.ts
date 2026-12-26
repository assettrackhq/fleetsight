// Only this app-created namespace is reclaimed. The callback does not establish recipient
// completion, so a granted URI keeps its backing file until the bounded retention expires.
import { Directory, File, Paths } from 'expo-file-system';
import { isAvailableAsync, shareAsync } from 'expo-sharing';
import { ApiError, cancelRequests } from '@/api/client';
import { LIMITS } from '@/config/limits';

const namespace = 'routly-shared';
const extensionPattern = /^\.[a-z0-9]{1,10}$/i;
// Keep reclaiming the original media prefix while new callers use the extension-neutral name.
const timestampPattern = /^routly-(?:media-)?(\d+)-\d+(?:\.[a-z0-9]{1,10})?$/i;
const expirySuffix = '-expiry';
const pendingSuffix = '.expiry.pending';
// Interrupted copy/delete publication on Android below 26 can leave a positive numeric prefix.
// A 2001 floor and canonical safe-integer syntax reject such fragments without rejecting a
// legitimate expired deadline when the process reads it long after its source was shared.
const expiryFloor = 1_000_000_000_000;
// Android timers use a signed 32-bit delay. This is a platform ceiling, not a product retention.
const timerLimitMs = 2_147_483_647;
const disposals = new Map<string, ReturnType<typeof setTimeout>>();
const activeFiles = new Set<string>();
const memoryExpiries = new Map<string, number>();
const pendingFiles = new Map<string, File>();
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
    const pending = pendingFiles.get(destination.uri);
    if (pending !== undefined) {
      if (pending.exists) pending.delete();
      pendingFiles.delete(destination.uri);
    }
  } catch {
    // The caller's original transport or handoff error takes precedence over best-effort cleanup.
  }
}

// Missing, unreadable, blank, malformed and implausibly early records never mean already expired.
function expiryValue(text: string): number | null {
  if (!/^[1-9]\d*$/.test(text.trim())) return null;
  const value = Number(text);
  return Number.isSafeInteger(value) && value >= expiryFloor ? value : null;
}

function retentionDeadline(now: number): number {
  // Fractional and overflowing durations must still produce canonical, recoverable expiry names.
  return Math.min(now + Math.trunc(LIMITS.shareFileRetentionMs), Number.MAX_SAFE_INTEGER);
}

function readFileExpiry(expiry: File): number | null | undefined {
  if (!expiry.exists) return undefined;
  try {
    return expiryValue(expiry.textSync());
  } catch {
    return null;
  }
}

function readExpiry(destination: File): number | null | undefined {
  return readFileExpiry(expiryFile(destination));
}

// The positive absolute deadline is encoded before the private temporary is created. Even an
// interrupted write therefore identifies its handoff-time expiry after a process restart.
const pendingPattern =
  /^(routly-(?:media-)?\d+-\d+(?:\.[a-z0-9]{1,10})?)\.(\d+)\.expiry\.pending$/i;
const pendingFile = (destination: File, expiresAt: number) =>
  new File(`${destination.uri}.${expiresAt}${pendingSuffix}`);

function publishExpiry(destination: File, pending: File, expiresAt: number): void {
  pendingFiles.set(destination.uri, pending);
  // Recovery loses the settlement timer on restart. Keep its absolute expiry authoritative even
  // when a repeated write or rename fails before the pruning pass considers the source itself.
  memoryExpiries.set(destination.uri, expiresAt);
  pending.writeSync(String(expiresAt));
  // Both implementations rename in one directory. Android below 26 copies then deletes, so a
  // caller must not take a partial destination as authoritative over the private pending name.
  pending.rename(expiryFile(destination).name);
  pendingFiles.delete(destination.uri);
  memoryExpiries.delete(destination.uri);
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
  // Recover metadata first: the source is named before its sidecar, and looking at that source
  // before its pending marker could incorrectly select the legacy creation-time fallback below.
  for (const entry of directory.list()) {
    if (!(entry instanceof File)) continue;
    if (entry.name.endsWith(expirySuffix)) {
      const sourceName = entry.name.slice(0, -expirySuffix.length);
      const source = new File(directory, sourceName);
      if (timestampPattern.test(sourceName) && !source.exists) removeHandoffFile(source);
      continue;
    }
    if (entry.name.endsWith(pendingSuffix)) {
      const match = entry.name.match(pendingPattern);
      const sourceName = match?.[1] ?? entry.name.slice(0, -pendingSuffix.length);
      if (!timestampPattern.test(sourceName)) continue;
      const source = new File(directory, sourceName);
      if (activeFiles.has(source.uri)) continue;
      if (!source.exists) {
        // A publication interrupted by removal has no source to retain. Only our exact temporary
        // namespace is reclaimed, never an unknown app file.
        try {
          entry.delete();
        } catch {
          // The next use can retry this best-effort cache cleanup.
        }
        continue;
      }
      const durable = readExpiry(source);
      const encoded = match?.[2] === undefined ? undefined : expiryValue(match[2]);
      const stored = readFileExpiry(entry);
      // A pending marker outranks the rename target: on Android 24--25 the latter can be a partial
      // copy. Its numeric payload also preserves the first deadline of an earlier unencoded marker.
      let expiresAt = encoded ?? stored ?? memoryExpiries.get(source.uri) ?? durable ?? undefined;
      if (expiresAt === undefined) {
        // An unencoded legacy marker with no recoverable payload gets exactly one in-process
        // deadline. Once its synchronous payload write succeeds, the same deadline survives cold
        // recovery and subsequent publication failures instead of advancing on every prune.
        expiresAt = retentionDeadline(now);
      }
      memoryExpiries.set(source.uri, expiresAt);
      if (expiresAt <= now) {
        removeHandoffFile(source);
        try {
          // Cold recovery has no pendingFiles entry for removeHandoffFile to discover.
          entry.delete();
        } catch {
          // The next use sees the missing source and retries this cache cleanup.
        }
      } else if (durable === expiresAt) {
        try {
          entry.delete();
          pendingFiles.delete(source.uri);
          memoryExpiries.delete(source.uri);
        } catch {
          // The matching complete expiry remains sufficient for the source pass.
        }
      } else {
        try {
          publishExpiry(source, entry, expiresAt);
        } catch {
          // Preserve the absolute expiry above even when a malformed target blocks this rename.
        }
      }
    }
  }
  for (const entry of directory.list()) {
    if (!(entry instanceof File) || activeFiles.has(entry.uri)) continue;
    if (entry.name.endsWith(expirySuffix) || entry.name.endsWith(pendingSuffix)) {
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

/** Account deletion leaves no handoff source or granted URI behind; saved external copies are untouched. */
export function clearHandoffFiles(): void {
  cancelRequests();
  for (const timer of disposals.values()) clearTimeout(timer);
  disposals.clear();
  activeFiles.clear();
  pendingFiles.clear();
  memoryExpiries.clear();
  try {
    // A previous deletion can have removed the namespace altogether; an older client can have
    // left the shared-cache parent missing too. This remains a best-effort identity cleanup.
    const directory = cacheDirectory();
    directory.create({ intermediates: true, idempotent: true });
    directory.delete();
  } catch {
    // Credential cleanup still completes when a platform holds a file open.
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
  const expiresAt = retentionDeadline(Date.now());
  activeFiles.delete(destination.uri);
  // The memory expiry is authoritative too: a cache bookkeeping failure cannot erode retention.
  memoryExpiries.set(destination.uri, expiresAt);
  try {
    // Publish a whole validated expiry using a pending name containing its authoritative deadline.
    // The rename may copy then delete on older Android, but its source and granted URI never move.
    const pending = pendingFile(destination, expiresAt);
    publishExpiry(destination, pending, expiresAt);
    memoryExpiries.delete(destination.uri);
  } catch {
    // shareAsync already settled. Keep the URI-backed file rather than deleting it and claiming
    // no handoff occurred; cache accounting is best effort after that point.
  }
  // Android resolves from OnActivityResult after granting content-URI access, not after the
  // recipient consumes it. Full configured retention starts only after that handoff settles.
  scheduleExpiry(destination, expiresAt);
}
