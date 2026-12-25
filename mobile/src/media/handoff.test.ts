import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LIMITS } from '@/config/limits';
import { createHandoffFile, handoffFile, pruneHandoffFiles } from './handoff';

const native = vi.hoisted(() => ({
  available: vi.fn<() => Promise<boolean>>(),
  directories: new Set<string>(),
  directoryCreate: vi.fn(),
  files: new Map<string, Uint8Array>(),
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
      native.files.set(this.uri, new TextEncoder().encode(content));
    }

    textSync() {
      return new TextDecoder().decode(native.files.get(this.uri));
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
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  native.available.mockReset();
  native.directoryCreate.mockReset();
  native.share.mockReset();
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

it('preserves the full handoff-based expiry when only the metadata survives a restart', async () => {
  const file = createHandoffFile('.csv');
  vi.advanceTimersByTime(60_000);
  await handoffFile(file, 'text/csv', 'Report.csv');
  const expiry = new TextDecoder().decode(native.files.get(`${file.uri}.expiry`));
  expect(Number(expiry)).toBe(Date.now() + LIMITS.shareFileRetentionMs);
  // No in-memory timer survives a process restart; the next-use pruner reads the durable record.
  vi.clearAllTimers();
  pruneHandoffFiles(Number(expiry) - 1);
  expect(native.files.has(file.uri)).toBe(true);
  pruneHandoffFiles(Number(expiry));
  expect(native.files.has(file.uri)).toBe(false);
  expect(native.files.has(`${file.uri}.expiry`)).toBe(false);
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

it('prunes generic and legacy timestamps by age while protecting unrelated files', () => {
  const expiredCsv = createHandoffFile('.csv');
  vi.advanceTimersByTime(LIMITS.shareFileRetentionMs + 1);
  const createdAt = Date.now() - LIMITS.shareFileRetentionMs - 1;
  const oldMedia = `file:///cache/routly-shared/routly-media-${createdAt}-1.mp4`;
  const protectedName = `file:///cache/routly-shared/user-named-${createdAt}-1.csv`;
  const outside = 'file:///another-cache/user-report.csv';
  native.files.set(oldMedia, new Uint8Array([1]));
  native.files.set(protectedName, new Uint8Array([2]));
  native.files.set(outside, new Uint8Array([3]));
  createHandoffFile('.csv');
  expect(native.files.has(expiredCsv.uri)).toBe(false);
  expect(native.files.has(oldMedia)).toBe(false);
  expect(native.files.has(protectedName)).toBe(true);
  expect(native.files.has(outside)).toBe(true);
});
