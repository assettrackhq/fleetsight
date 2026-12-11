// The console never writes down a wire shape: it takes the type from the contract, which the
// server's drift check holds to the answers the routes give. A hand-written copy would typecheck
// against nothing and drift silently, so a declaration here that shares its name with a shape the
// contract already describes fails. Shapes no route serves — a zone the settings screen edits and
// keeps to itself — are the console's own and stay.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const here = import.meta.dirname;
const wire = new Set(
  Object.keys(
    (
      JSON.parse(
        readFileSync(join(here, '../../../../../packages/contract/openapi.json'), 'utf8'),
      ) as { components: { schemas: Record<string, unknown> } }
    ).components.schemas,
  ),
);

const declared = readdirSync(here)
  .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
  .flatMap((file) => {
    const src = readFileSync(join(here, file), 'utf8');
    /// Only a declaration, never a re-export: `export type { Unit } from …` names the same words
    /// and is the thing this directory is for.
    return [...src.matchAll(/^export (?:type|interface) (\w+)(?=[\s<=])/gm)]
      .filter((m) => !/^export type \{/.test(m[0]))
      .map((m) => `${file}: ${m[1]}`);
  });

it('writes down no shape the contract already describes', () => {
  const copies = declared.filter((d) => wire.has(d.split(': ')[1] as string));
  expect(copies).toEqual([]);
});
