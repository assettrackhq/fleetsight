import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { zip } from './zip.js';

async function collect(gen: AsyncGenerator<Uint8Array>) {
  const parts: Uint8Array[] = [];
  for await (const p of gen) parts.push(p);
  return Buffer.concat(parts);
}

async function* chunks(...texts: string[]) {
  for (const t of texts) yield new TextEncoder().encode(t);
}

it('writes an archive whose entries come back byte for byte', async () => {
  const bytes = await collect(
    zip([
      { name: 'index.csv', data: new TextEncoder().encode('file,channel\na.mp4,1\n') },
      { name: 'ch1/a.mp4', data: chunks('hello ', 'world') },
    ]),
  );
  // End of central directory: two entries.
  expect(bytes.readUInt32LE(bytes.length - 22)).toBe(0x06054b50);
  expect(bytes.readUInt16LE(bytes.length - 12)).toBe(2);

  const dir = mkdtempSync(join(tmpdir(), 'zip-'));
  writeFileSync(join(dir, 'a.zip'), bytes);
  // Each local header names its entry as the central directory does.
  expect(bytes.readUInt16LE(26)).toBe('index.csv'.length);
  expect(bytes.subarray(30, 39).toString()).toBe('index.csv');
  try {
    // unzip exits non-zero on a warning too, and a warning is a broken archive for someone.
    execFileSync('unzip', ['-o', 'a.zip'], { cwd: dir });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return; // no unzip on this machine
    throw error;
  }
  expect(readFileSync(join(dir, 'ch1/a.mp4'), 'utf8')).toBe('hello world');
  expect(readFileSync(join(dir, 'index.csv'), 'utf8')).toContain('a.mp4,1');
});
