// One way between screens: nav.tsx is where the router's own Link and useNavigate are reached, so
// every move warms the next chunk and crossfades. A screen that imports them directly does neither.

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

const importers = (name: string) =>
  sources(SRC)
    .filter((f) =>
      new RegExp(`\\b${name}\\b[^}]*\\} from 'react-router-dom'`).test(readFileSync(f, 'utf8')),
    )
    .map((f) => f.slice(SRC.length + 1));

test('Link and NavLink come from components/nav.tsx alone', () => {
  expect(importers('Link')).toEqual(['components/nav.tsx']);
  expect(importers('NavLink')).toEqual(['components/nav.tsx']);
});

test('useNavigate is reached in components/nav.tsx alone', () => {
  expect(importers('useNavigate')).toEqual(['components/nav.tsx']);
});
