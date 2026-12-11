// Tailwind drops a class it has no step for without a word, and a pixel size in brackets compiles
// fine, so a size from outside the scale would only show up as text a pixel off. This holds the
// source to the scale, and the scale's names in TypeScript to the ones the theme declares.

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { expect, it } from 'vitest';
import { TEXT_SIZES } from './type-scale';

const src = join(import.meta.dirname, '..');

function* sources(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'paraglide') yield* sources(path);
    } else if (/\.tsx?$/.test(entry.name) && !entry.name.endsWith('.test.ts')) yield path;
  }
}

/** A bracketed length, a step of Tailwind's own scale, or a number handed to an SVG font size. */
const OFF_SCALE =
  /text-\[(?:length:)?[\d.]+(?:px|rem|em)\]|(?<![\w-])text-(?:xs|sm|base|lg|[2-9]?xl)(?![\w-])|fontSize[=:]\s*\{?["']?[\d.]/g;

it('draws text only at a step of the type scale', () => {
  const found = [...sources(src)].flatMap((path) =>
    [...readFileSync(path, 'utf8').matchAll(OFF_SCALE)].map(
      (m) => `${relative(src, path)}: ${m[0]}`,
    ),
  );
  expect(found).toEqual([]);
});

it('names the same steps the theme declares', () => {
  const css = readFileSync(join(src, 'styles/index.css'), 'utf8');
  const declared = [...css.matchAll(/^\s*--text-([\w-]+):\s*[\d.]+px;/gm)].map((m) => m[1]);
  expect(declared).toEqual(TEXT_SIZES);
});
