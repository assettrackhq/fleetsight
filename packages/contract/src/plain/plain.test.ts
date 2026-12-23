// What is in this folder reaches a console before it has parsed anything, so nothing here may
// bring zod along: no import of it, and no import of a module that has it. A type import is erased.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { appearance } from '../appearance.js';
import { APPEARANCE_CHOICES, PLAIN_APPEARANCE, readAppearanceField } from './appearance.js';

const here = import.meta.dirname;
const entries = readdirSync(here, { withFileTypes: true });
const files = entries
  .filter((e) => e.isFile() && e.name.endsWith('.ts') && !e.name.endsWith('.test.ts'))
  .map((e) => e.name);

/// Every specifier that survives compilation: `from '…'` of an import or re-export that is not
/// `import type`, a bare `import '…'`, and a dynamic `import('…')`.
function loaded(src: string): string[] {
  const code = src.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
  const from = [...code.matchAll(/^(?:import|export)\s+(type\s+)?[^;]*?from\s+'([^']+)'/gms)]
    .filter((m) => !m[1])
    .map((m) => m[2]);
  const bare = [...code.matchAll(/^import\s+'([^']+)'/gm)].map((m) => m[1]);
  const dynamic = [...code.matchAll(/\bimport\s*\(\s*'([^']+)'/g)].map((m) => m[1]);
  return [...from, ...bare, ...dynamic].filter((s): s is string => s !== undefined);
}

describe('plain modules', () => {
  it('sit in one flat folder, so "./" always means a file checked here', () => {
    expect(entries.filter((e) => e.isDirectory()).map((e) => e.name)).toEqual([]);
  });

  it.each(files)('%s loads nothing outside this folder', (file) => {
    const outside = loaded(readFileSync(join(here, file), 'utf8')).filter(
      (from) => !from.startsWith('./'),
    );
    expect(outside).toEqual([]);
  });

  it('sees the three ways a module is loaded', () => {
    expect(
      loaded(
        [
          "import { z } from 'zod';",
          "import 'side-effect';",
          "const x = await import('lazy');",
          "export * from '../schema.js';",
          "import type { T } from 'zod';",
          "// import 'commented';",
        ].join('\n'),
      ),
    ).toEqual(['zod', '../schema.js', 'side-effect', 'lazy']);
  });
});

describe('the plain entry', () => {
  it('is exported as the ./plain subpath and re-exported from the barrel', () => {
    const pkg = JSON.parse(readFileSync(join(here, '../../package.json'), 'utf8')) as {
      exports: Record<string, string>;
    };
    expect(pkg.exports['./plain']).toBe('./src/plain/index.ts');
    expect(readFileSync(join(here, '../index.ts'), 'utf8')).toContain(
      "export * from './plain/index.js';",
    );
  });
});

describe('readAppearanceField', () => {
  it('accepts exactly what the appearance schema accepts, field by field', () => {
    const probes = [
      ...Object.values(APPEARANCE_CHOICES).flat(),
      'nope',
      '',
      true,
      false,
      0,
      null,
      undefined,
    ];
    for (const key of Object.keys(PLAIN_APPEARANCE) as (keyof typeof PLAIN_APPEARANCE)[]) {
      for (const probe of probes) {
        const schema = appearance.shape[key].safeParse(probe).success;
        expect([key, probe, readAppearanceField(key, probe) !== undefined]).toEqual([
          key,
          probe,
          schema,
        ]);
      }
    }
  });
});
