import { readdirSync, readFileSync } from 'node:fs';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const MOBILE = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

const sources = (directory: string): string[] =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sources(path);
    return ['.ts', '.tsx'].includes(extname(entry.name)) ? [path] : [];
  });

const importsOf = (text: string): string[] => {
  const found: string[] = [];
  const declarations = /(?:import|export)\s+[^;]*?\sfrom\s*['"]([^'"]+)['"]/g;
  const dynamic = /(?:import\s*\(|require\s*\()\s*['"]([^'"]+)['"]\s*\)/g;
  for (const pattern of [declarations, dynamic]) {
    for (const match of text.matchAll(pattern)) found.push(match[1] ?? '');
  }
  return found;
};

describe('mobile import boundary', () => {
  it('finds no zod or relative import that leaves mobile, including the generated schema', () => {
    const breaks: string[] = [];
    const files = ['app', 'src'].flatMap((dir) => sources(join(MOBILE, dir)));
    for (const file of files) {
      for (const specifier of importsOf(readFileSync(file, 'utf8'))) {
        const name = relative(MOBILE, file);
        if (specifier === 'zod' || specifier.startsWith('zod/'))
          breaks.push(`${name}: ${specifier}`);
        if (specifier.startsWith('@routly/')) breaks.push(`${name}: ${specifier}`);
        if (!specifier.startsWith('.')) continue;
        const target = resolve(dirname(file), specifier);
        if (relative(MOBILE, target).startsWith('..')) breaks.push(`${name}: ${specifier}`);
      }
    }
    expect(files.length).toBeGreaterThan(50);
    expect(breaks).toEqual([]);
  });
});
