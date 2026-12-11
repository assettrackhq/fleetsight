// One import path for icons: icons.tsx is where lucide is reached, and nothing else names it.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';

const SRC = join(import.meta.dirname, '..');

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return sources(path);
    return /\.tsx?$/.test(e.name) && !e.name.includes('.test.') ? [path] : [];
  });
}

test('lucide-react is imported in components/icons.tsx alone', () => {
  const named = sources(SRC)
    .filter((f) => readFileSync(f, 'utf8').includes("from 'lucide-react'"))
    .map((f) => f.slice(SRC.length + 1));
  expect(named).toEqual(['components/icons.tsx']);
});
