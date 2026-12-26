import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LIMITS } from '@/config/limits';
import { clearHandoffFiles, createHandoffFile, handoffFile, pruneHandoffFiles } from './handoff';

const native = vi.hoisted(() => ({
  available: vi.fn<() => Promise<boolean>>(),
  directories: new Set<string>(),
  directoryCreate: vi.fn(),
  files: new Map<string, Uint8Array>(),
  writeSync: vi.fn<(uri: string, content: string) => void>(),
  rename: vi.fn<(uri: string, name: string) => void>(),
  directoryDelete: vi.fn<(uri: string) => void>(),
  share: vi.fn<(uri: string, options: object) => Promise<void>>(),
}));

// The mock keeps the installed SDK's default: a child file cannot create a missing parent.
vi.mock('expo-file-system', () => {
  const uriFor = (...parts: unknown[]): string => {
    if (parts.length === 1 && typeof parts[0] === 'string') return parts[0];
    const base = parts[0] as { uri: string };
    return `${base.uri}/${parts.slice(1).join('/')}`;
  };

  class FakeDirectory {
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

    delete() {
      native.directoryDelete(this.uri);
      native.directories.delete(this.uri);
      for (const uri of native.files.keys()) {
        if (uri.startsWith(`${this.uri}/`)) native.files.delete(uri);
      }
    }

    list() {
      return [...native.files.keys()]
        .filter((uri) => uri.startsWith(`${this.uri}/`))
        .map((uri) => new FakeFile(uri));
    }
  }

  class FakeFile {
    uri: string;

    constructor(...parts: unknown[]) {
      this.uri = uriFor(...parts);
    }

    get name() {
      return this.uri.split('/').at(-1) ?? '';
    }

    get exists() {
      return native.files.has(this.uri);
    }

    create(options?: { overwrite: boolean }) {
      if (this.exists && !options?.overwrite) throw new Error('already exists');
      const parent = this.uri.split('/').slice(0, -1).join('/');
      if (!native.directories.has(parent)) throw new Error('missing parent');
      native.files.set(this.uri, new Uint8Array());
    }

    writeSync(content: string) {
      native.writeSync(this.uri, content);
    }

    textSync() {
      return new TextDecoder().decode(native.files.get(this.uri));
    }

    rename(name: string) {
      const parts = this.uri.split('/');
      parts[parts.length - 1] = name;
      const uri = parts.join('/');
      native.rename(this.uri, uri);
      this.uri = uri;
    }

    delete() {
      native.files.delete(this.uri);
    }
  }

  return { Directory: FakeDirectory, File: FakeFile, Paths: { cache: { uri: 'file:///cache' } } };
});
vi.mock('expo-sharing', () => ({ isAvailableAsync: native.available, shareAsync: native.share }));
vi.hoisted(() => Object.assign(globalThis, { __DEV__: false }));

beforeEach(() => {
  vi.useFakeTimers();
  native.available.mockResolvedValue(true);
  native.share.mockResolvedValue(undefined);
  native.writeSync.mockImplementation((uri, content) => {
    native.files.set(uri, new TextEncoder().encode(content));
  });
  native.rename.mockImplementation((oldUri, newUri) => {
    const bytes = native.files.get(oldUri);
    if (bytes === undefined) throw new Error('file to rename does not exist');
    native.files.delete(oldUri);
    native.files.set(newUri, bytes);
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  native.available.mockReset();
  native.directoryCreate.mockReset();
  native.rename.mockReset();
  native.share.mockReset();
  native.writeSync.mockReset();
  native.directories.clear();
  native.files.clear();
});

it('creates a cold namespace idempotently before each generic timestamped file', () => {
  const first = createHandoffFile('.csv');
  const second = createHandoffFile('.csv');
  expect(first.uri).not.toBe(second.uri);
  expect(first.uri).toMatch(/^file:\/\/\/cache\/routly-shared\/routly-\d+-\d+\.csv$/);
  expect(native.files.get(first.uri)).toHaveLength(0);
  expect(native.files.get(second.uri)).toHaveLength(0);
  expect(native.directoryCreate).toHaveBeenCalledTimes(2);
  expect(native.directoryCreate).toHaveBeenCalledWith({ intermediates: true, idempotent: true });
});

it('validates the extension before creating a file', () => {
  expect(() => createHandoffFile('../other-cache/report.csv')).toThrow('handoff extension');
  expect(() => createHandoffFile('csv')).toThrow('handoff extension');
  expect(native.files.size).toBe(0);
});

it('hands a generic file URI to the system and retains its backing file', async () => {
  const file = createHandoffFile('.csv');
  const bytes = new TextEncoder().encode('Metric,Value\nDistance,10\n');
  native.files.set(file.uri, bytes);
  await handoffFile(file, 'text/csv', 'Report.csv');
  expect(native.share).toHaveBeenCalledWith(file.uri, {
    mimeType: 'text/csv',
    dialogTitle: 'Report.csv',
  });
  // OnActivityResult-style settlement is not recipient completion: the backing URI remains.
  expect(native.files.get(file.uri)).toHaveLength(bytes.byteLength);
  await vi.advanceTimersByTimeAsync(LIMITS.shareFileRetentionMs);
  expect(native.files.has(file.uri)).toBe(false);
});

it('keeps a valid .expiry source separate from its private metadata lifecycle', async () => {
  const file = createHandoffFile('.expiry');
  const bytes = new TextEncoder().encode('saved bytes');
  native.files.set(file.uri, bytes);
  await handoffFile(file, 'video/mp4', 'Clip.expiry');
  expect(native.share).toHaveBeenCalledWith(file.uri, {
    mimeType: 'video/mp4',
    dialogTitle: 'Clip.expiry',
  });
  expect(native.files.has(`${file.uri}-expiry`)).toBe(true);
  pruneHandoffFiles();
  expect(native.files.get(file.uri)).toEqual(bytes);
  pruneHandoffFiles(Date.now() + LIMITS.shareFileRetentionMs - 1);
  expect(native.files.get(file.uri)).toEqual(bytes);
  await vi.advanceTimersByTimeAsync(LIMITS.shareFileRetentionMs);
  expect(native.files.has(file.uri)).toBe(false);
  expect(native.files.has(`${file.uri}-expiry`)).toBe(false);
});

it('preserves the full handoff-based expiry when only the metadata survives a restart', async () => {
  const file = createHandoffFile('.csv');
  vi.advanceTimersByTime(60_000);
  await handoffFile(file, 'text/csv', 'Report.csv');
  const expiry = new TextDecoder().decode(native.files.get(`${file.uri}-expiry`));
  expect(Number(expiry)).toBe(Date.now() + LIMITS.shareFileRetentionMs);
  // No in-memory timer survives a process restart; the next-use pruner reads the durable record.
  vi.clearAllTimers();
  pruneHandoffFiles(Number(expiry) - 1);
  expect(native.files.has(file.uri)).toBe(true);
  pruneHandoffFiles(Number(expiry));
  expect(native.files.has(file.uri)).toBe(false);
  expect(native.files.has(`${file.uri}-expiry`)).toBe(false);
});

it('reschedules a long configured retention without deleting at the native timer limit', async () => {
  const timerLimitMs = 2_147_483_647;
  vi.spyOn(LIMITS, 'shareFileRetentionMs', 'get').mockReturnValue(timerLimitMs + 1_000);
  const file = createHandoffFile('.csv');
  await handoffFile(file);
  await vi.advanceTimersByTimeAsync(timerLimitMs);
  expect(native.files.has(file.uri)).toBe(true);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(native.files.has(file.uri)).toBe(false);
});

it('keeps retention monotonic when the wall clock moves backwards', async () => {
  const file = createHandoffFile('.csv');
  native.files.set(file.uri, new Uint8Array([1]));
  await handoffFile(file, 'text/csv');
  vi.setSystemTime(Date.now() - LIMITS.shareFileRetentionMs * 2);
  await vi.advanceTimersByTimeAsync(LIMITS.shareFileRetentionMs - 1);
  expect(native.files.has(file.uri)).toBe(true);
  await vi.advanceTimersByTimeAsync(1);
  expect(native.files.has(file.uri)).toBe(false);
});

it('protects an active file from a second download before its handoff settles', async () => {
  let settleShare: (() => void) | undefined;
  native.share.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      settleShare = resolve;
    }),
  );
  const active = createHandoffFile('.csv');
  const handoff = handoffFile(active, 'text/csv');
  await vi.advanceTimersByTimeAsync(LIMITS.shareFileRetentionMs + 1);
  const next = createHandoffFile('.csv');
  expect(native.share).not.toHaveBeenCalledWith(next.uri, expect.anything());
  expect(() => pruneHandoffFiles()).not.toThrow();
  expect(native.files.has(active.uri)).toBe(true);
  pruneHandoffFiles();
  if (settleShare === undefined) throw new Error('Expected the handoff to be pending.');
  settleShare();
  await handoff;
  expect(native.files.has(active.uri)).toBe(true);
  pruneHandoffFiles(Date.now() + LIMITS.shareFileRetentionMs);
  expect(native.files.has(active.uri)).toBe(false);
});

async function rejectedHandoffWithInvalidExpiry(value: string, sequence: number): Promise<void> {
  const uri = `file:///cache/routly-shared/routly-${Date.now()}-${sequence}.mp4`;
  const bytes = new TextEncoder().encode('saved bytes');
  native.directories.add('file:///cache/routly-shared');
  native.files.set(uri, bytes);
  native.files.set(`${uri}-expiry`, new TextEncoder().encode(value));
  expect(native.files.has(uri)).toBe(true);
  expect(native.files.has(`${uri}-expiry`)).toBe(true);
  pruneHandoffFiles(Date.now() + LIMITS.shareFileRetentionMs + 1_000_000);
  expect(native.files.get(uri), value).toEqual(bytes);
}

it('rejects blank, zero, negative, malformed and infinite restart expiry records', async () => {
  let sequence = 0;
  for (const value of ['', ' ', '0', '-1', 'not-a-deadline', 'Infinity']) {
    sequence += 1;
    await rejectedHandoffWithInvalidExpiry(value, sequence);
  }
});

it('keeps the settled handoff with in-memory expiry when metadata creation rejects', async () => {
  const file = createHandoffFile('.mp4');
  native.files.set(file.uri, new Uint8Array([1, 2]));
  native.writeSync.mockImplementationOnce(() => {
    throw new Error('expiry creation failed');
  });
  await expect(handoffFile(file, 'video/mp4')).resolves.toBeUndefined();
  pruneHandoffFiles(Date.now() + LIMITS.shareFileRetentionMs - 1);
  expect(native.files.has(file.uri)).toBe(true);
  await vi.advanceTimersByTimeAsync(LIMITS.shareFileRetentionMs);
  expect(native.files.has(file.uri)).toBe(false);
});

it('keeps the settled handoff with in-memory expiry when metadata writing rejects', async () => {
  const file = createHandoffFile('.mp4');
  native.files.set(file.uri, new Uint8Array([1, 2]));
  native.writeSync.mockImplementationOnce(() => {
    throw new Error('expiry write failed');
  });
  await expect(handoffFile(file, 'video/mp4')).resolves.toBeUndefined();
  pruneHandoffFiles(Date.now() + LIMITS.shareFileRetentionMs - 1);
  expect(native.files.has(file.uri)).toBe(true);
  await vi.advanceTimersByTimeAsync(LIMITS.shareFileRetentionMs);
  expect(native.files.has(file.uri)).toBe(false);
});

it('recovers an old handed-off source and incomplete pending metadata after restart', () => {
  const uri = `file:///cache/routly-shared/routly-${Date.now() - LIMITS.shareFileRetentionMs - 1}-77.csv`;
  const expiresAt = Date.now() + LIMITS.shareFileRetentionMs;
  const bytes = new Uint8Array([1, 2, 3]);
  native.directories.add('file:///cache/routly-shared');
  native.files.set(uri, bytes);
  // A cold process has no memory expiry, but the temporary name retains the settlement deadline
  // even if its write was interrupted after creating an empty payload.
  native.files.set(`${uri}.${expiresAt}.expiry.pending`, new Uint8Array());
  pruneHandoffFiles();
  expect(native.files.get(uri)).toEqual(bytes);
  expect(new TextDecoder().decode(native.files.get(`${uri}-expiry`))).toBe(String(expiresAt));
  expect(native.files.has(`${uri}.${expiresAt}.expiry.pending`)).toBe(false);
  pruneHandoffFiles(expiresAt - 1);
  expect(native.files.has(uri)).toBe(true);
  pruneHandoffFiles(expiresAt);
  expect(native.files.has(uri)).toBe(false);
});

it('preserves an old source while recovery publication keeps failing', () => {
  const uri = `file:///cache/routly-shared/routly-${Date.now() - LIMITS.shareFileRetentionMs - 1}-79.csv`;
  const expiresAt = Date.now() + LIMITS.shareFileRetentionMs;
  const pending = `${uri}.${expiresAt}.expiry.pending`;
  const bytes = new Uint8Array([1, 2, 3]);
  native.directories.add('file:///cache/routly-shared');
  native.files.set(uri, bytes);
  native.files.set(pending, new Uint8Array());
  native.rename.mockImplementation(() => {
    throw new Error('recovery rename failed');
  });
  pruneHandoffFiles();
  expect(native.files.get(uri)).toEqual(bytes);
  expect(native.files.has(pending)).toBe(true);
  // Repeated publication failure must not discard the recovered expiry before the source pass.
  pruneHandoffFiles(expiresAt - 1);
  expect(native.files.get(uri)).toEqual(bytes);
  pruneHandoffFiles(expiresAt);
  expect(native.files.has(uri)).toBe(false);
  expect(native.files.has(pending)).toBe(false);
});

it('bounds recovery of an old source marked by an earlier incomplete pending file', () => {
  const uri = `file:///cache/routly-shared/routly-${Date.now() - LIMITS.shareFileRetentionMs - 1}-88.csv`;
  native.directories.add('file:///cache/routly-shared');
  native.files.set(uri, new Uint8Array([1, 2, 3]));
  native.files.set(`${uri}.expiry.pending`, new Uint8Array());
  pruneHandoffFiles();
  expect(native.files.has(uri)).toBe(true);
  const expiresAt = Number(new TextDecoder().decode(native.files.get(`${uri}-expiry`)));
  expect(expiresAt).toBe(Date.now() + LIMITS.shareFileRetentionMs);
  expect(native.files.has(`${uri}.expiry.pending`)).toBe(false);
  pruneHandoffFiles(expiresAt - 1);
  expect(native.files.has(uri)).toBe(true);
  pruneHandoffFiles(expiresAt);
  expect(native.files.has(uri)).toBe(false);
});

it('preserves the first legacy deadline when cold recovery publication keeps failing', async () => {
  const uri = `file:///cache/routly-shared/routly-${Date.now() - LIMITS.shareFileRetentionMs - 1}-89.csv`;
  const pending = `${uri}.expiry.pending`;
  native.directories.add('file:///cache/routly-shared');
  native.files.set(uri, new Uint8Array([1, 2, 3]));
  native.files.set(pending, new Uint8Array());
  native.rename.mockImplementation(() => {
    throw new Error('recovery rename failed');
  });
  const expiresAt = Date.now() + LIMITS.shareFileRetentionMs;
  pruneHandoffFiles();
  expect(new TextDecoder().decode(native.files.get(pending))).toBe(String(expiresAt));
  // A fresh module models a cold process: no memory expiry can carry the first observation.
  vi.resetModules();
  const secondRecovery = await import('./handoff');
  secondRecovery.pruneHandoffFiles(expiresAt - 1);
  expect(new TextDecoder().decode(native.files.get(pending))).toBe(String(expiresAt));
  expect(native.files.has(uri)).toBe(true);
  vi.resetModules();
  const finalRecovery = await import('./handoff');
  finalRecovery.pruneHandoffFiles(expiresAt);
  expect(native.files.has(uri)).toBe(false);
  expect(native.files.has(pending)).toBe(false);
});

it.each(['17', ''])('respects the pending expiry over a partial final record: %j', (partial) => {
  const uri = `file:///cache/routly-shared/routly-${Date.now()}-90.csv`;
  const pending = `${uri}.${Date.now() + LIMITS.shareFileRetentionMs}.expiry.pending`;
  const expiresAt = Date.now() + LIMITS.shareFileRetentionMs;
  native.directories.add('file:///cache/routly-shared');
  native.files.set(uri, new Uint8Array([1, 2, 3]));
  native.files.set(`${uri}-expiry`, new TextEncoder().encode(partial));
  native.files.set(pending, new Uint8Array());
  native.rename.mockImplementation(() => {
    throw new Error('destination of interrupted copy exists');
  });
  pruneHandoffFiles();
  expect(native.files.has(uri)).toBe(true);
  expect(native.files.has(pending)).toBe(true);
  pruneHandoffFiles(expiresAt - 1);
  expect(native.files.has(uri)).toBe(true);
  pruneHandoffFiles(expiresAt);
  expect(native.files.has(uri)).toBe(false);
  expect(native.files.has(`${uri}-expiry`)).toBe(false);
  expect(native.files.has(pending)).toBe(false);
});

it('normalizes configured deadline arithmetic for cold recovery', async () => {
  let durationMs = 1000.9;
  vi.resetModules();
  vi.doMock('@/config/limits', () => ({
    LIMITS: {
      ...LIMITS,
      get shareFileRetentionMs() {
        return durationMs;
      },
    },
  }));
  const bounded = await import('./handoff');
  const file = bounded.createHandoffFile('.csv');
  await bounded.handoffFile(file, 'text/csv');
  const deadline = Date.now() + 1000;
  expect(new TextDecoder().decode(native.files.get(`${file.uri}-expiry`))).toBe(String(deadline));

  durationMs = Number.MAX_VALUE;
  const huge = bounded.createHandoffFile('.csv');
  await bounded.handoffFile(huge, 'text/csv');
  const capped = Number(new TextDecoder().decode(native.files.get(`${huge.uri}-expiry`)));
  expect(capped).toBe(Number.MAX_SAFE_INTEGER);
  vi.resetModules();
  const { pruneHandoffFiles } = await import('./handoff');
  pruneHandoffFiles(Number.MAX_SAFE_INTEGER);
  expect(huge.exists).toBe(false);
  vi.doUnmock('@/config/limits');
});

it('clears only the handoff namespace on account deletion, including a cold directory', () => {
  const first = createHandoffFile('.txt');
  const second = createHandoffFile('.csv');
  const outside = 'file:///another-cache/private.csv';
  native.files.set(outside, new Uint8Array([1]));
  clearHandoffFiles();
  expect(native.directoryDelete).toHaveBeenCalledWith('file:///cache/routly-shared');
  expect(native.files.has(first.uri)).toBe(false);
  expect(native.files.has(second.uri)).toBe(false);
  expect(native.files.has(outside)).toBe(true);
  expect(() => clearHandoffFiles()).not.toThrow();
});

it('prunes generic and legacy timestamps by age while protecting unrelated files', () => {
  // This file predates in-process bookkeeping and expiry sidecars, so legacy pruning still applies.
  const expiresBefore = Date.now() - LIMITS.shareFileRetentionMs - 1;
  const expiredCsv = `file:///cache/routly-shared/routly-${expiresBefore}-1.csv`;
  vi.advanceTimersByTime(LIMITS.shareFileRetentionMs + 1);
  const oldMedia = `file:///cache/routly-shared/routly-media-${expiresBefore}-1.mp4`;
  const protectedName = `file:///cache/routly-shared/user-named-${expiresBefore}-1.csv`;
  const outside = 'file:///another-cache/user-report.csv';
  native.files.set(oldMedia, new Uint8Array([1]));
  native.files.set(expiredCsv, new Uint8Array([1]));
  native.directories.add('file:///cache/routly-shared');
  native.files.set(protectedName, new Uint8Array([2]));
  native.files.set(outside, new Uint8Array([3]));
  pruneHandoffFiles();
  expect(native.files.has(oldMedia)).toBe(false);
  expect(native.files.has(expiredCsv)).toBe(false);
  pruneHandoffFiles();
  expect(native.files.has(protectedName)).toBe(true);
  expect(native.files.has(outside)).toBe(true);
});
