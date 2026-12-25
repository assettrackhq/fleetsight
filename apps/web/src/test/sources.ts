// Shared reader for the tests that hold an invariant over the production source tree. Reading the
// tree once per worker keeps the three inventory checks from loading it three times.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const SRC = join(import.meta.dirname, '..');

export type SourceFile = { path: string; text: string };

let cached: SourceFile[] | undefined;

/** Every production TypeScript file under src, with its path relative to src. */
export function sourceFiles(): SourceFile[] {
  if (cached) return cached;
  const walk = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return walk(path);
      return /\.tsx?$/.test(entry.name) && !entry.name.includes('.test.') ? [path] : [];
    });
  cached = walk(SRC).map((path) => ({
    path: path.slice(SRC.length + 1),
    text: readFileSync(path, 'utf8'),
  }));
  return cached;
}

/** Production files whose source contains [text]. */
export const sourcesContaining = (text: string): string[] =>
  sourceFiles()
    .filter((file) => file.text.includes(text))
    .map((file) => file.path);

/** Production files whose source matches [pattern]. */
export const sourcesMatching = (pattern: RegExp): string[] =>
  sourceFiles()
    .filter((file) => pattern.test(file.text))
    .map((file) => file.path);
