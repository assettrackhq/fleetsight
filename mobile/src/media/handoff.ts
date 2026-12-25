// Only this app-created namespace is reclaimed. The callback does not establish recipient
// completion, so a granted URI keeps its backing file until the bounded retention expires.
import { Directory, File, Paths } from 'expo-file-system';
import { isAvailableAsync, shareAsync } from 'expo-sharing';
import { LIMITS } from '@/config/limits';

const namespace = 'routly-shared';
const extensionPattern = /^\.[a-z0-9]{1,10}$/i;
// Keep reclaiming the original media prefix while new callers use the extension-neutral name.
const timestampPattern = /^routly-(?:media-)?(\d+)-\d+(?:\.[a-z0-9]{1,10})?$/i;
const disposals = new Map<string, ReturnType<typeof setTimeout>>();
let sequence = 0;

const cacheDirectory = () => new Directory(Paths.cache, namespace);

export function removeHandoffFile(destination: File): void {
  const disposal = disposals.get(destination.uri);
  if (disposal !== undefined) clearTimeout(disposal);
  disposals.delete(destination.uri);
  try {
    if (destination.exists) destination.delete();
  } catch {
    // The caller's original transport or handoff error takes precedence over best-effort cleanup.
  }
}

/** Reclaims only our own timestamped files, whatever their validated extension may be. */
export function pruneHandoffFiles(now = Date.now()): void {
  const directory = cacheDirectory();
  if (!directory.exists) return;
  for (const entry of directory.list()) {
    if (!(entry instanceof File)) continue;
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
  destination.create({ overwrite: false });
  return destination;
}

export async function handoffFile(
  destination: File,
  mimeType?: string,
  dialogTitle?: string,
): Promise<void> {
  if (!(await isAvailableAsync())) {
    throw new Error('The system save or share sheet is unavailable.');
  }
  await shareAsync(destination.uri, { mimeType, dialogTitle });
  const createdAt = Number(destination.name.match(timestampPattern)?.[1]) || Date.now();
  const delay = Math.max(0, createdAt + LIMITS.shareFileRetentionMs - Date.now());
  // Android resolves from OnActivityResult after granting content-URI access, not after the chosen
  // recipient has consumed it. Expiry is a bounded cache lifecycle, never external-save evidence.
  const timer = setTimeout(() => removeHandoffFile(destination), delay);
  disposals.set(destination.uri, timer);
}
