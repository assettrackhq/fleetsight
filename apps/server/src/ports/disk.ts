// Media as files under one folder on this disk.
import { createReadStream } from 'node:fs';
import { lstat, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, normalize, resolve, sep } from 'node:path';
import type { Media } from './index.js';

/// The folder is made by the first write, so a command that never stores a file leaves no trace.
export function diskMedia(folder: string): Media {
  const root = resolve(folder);

  const inside = (key: string): string | null => {
    if (isAbsolute(key)) return null;
    const abs = resolve(join(root, normalize(key)));
    return abs !== root && abs.startsWith(root + sep) ? abs : null;
  };

  return {
    holds: (key) => inside(key) !== null,
    async size(key) {
      const abs = inside(key);
      const info = abs ? await stat(abs).catch(() => null) : null;
      return info?.isFile() ? info.size : null;
    },
    async read(key) {
      const abs = inside(key);
      return abs ? readFile(abs).catch(() => null) : null;
    },
    open(key, range) {
      const abs = inside(key);
      if (!abs) throw new Error(`refused storage key ${key}`);
      return createReadStream(abs, range);
    },
    async write(key, bytes) {
      const abs = inside(key);
      if (!abs) throw new Error(`refused storage key ${key}`);
      await mkdir(dirname(abs), { recursive: true });
      await writeFile(abs, bytes);
    },
    async remove(key) {
      const abs = inside(key);
      if (!abs) return;
      try {
        /// A missing file is already removed. A key may name a folder (`a/` or empty); the gateway
        /// deletes files only. Permission or I/O failures must stay retryable instead.
        const info = await lstat(abs);
        if (info.isFile()) await rm(abs, { force: true });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
    },
  };
}
