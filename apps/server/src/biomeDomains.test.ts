// biome.json names every server domain module twice by hand: once for the routes and MCP tools,
// once for the rest of the server. A module missing from either list is imported file by file
// without the linter noticing, so both lists are held to the folders under domain/ that have an
// index.ts.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

interface RestrictedImports {
  options?: { patterns?: { group?: string[] }[] };
}
interface Override {
  includes?: string[];
  linter?: { rules?: { style?: { noRestrictedImports?: RestrictedImports } } };
}

const root = fileURLToPath(new URL('../../../', import.meta.url));
const config = JSON.parse(readFileSync(`${root}biome.json`, 'utf8')) as { overrides: Override[] };

const groups = config.overrides
  .map((override) => override.linter?.rules?.style?.noRestrictedImports?.options?.patterns)
  .flatMap((patterns) => patterns?.map((pattern) => pattern.group ?? []) ?? [])
  .filter((group) => group.includes('**/core/**'));

const modulesIn = (group: string[]): string[] =>
  group
    .map((entry) => /^\*\*\/([^/]+)\/\*\*$/.exec(entry)?.[1])
    .filter((name): name is string => name !== undefined)
    .sort();

const domain = `${root}apps/server/src/domain`;
const directories = readdirSync(domain, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && existsSync(`${domain}/${entry.name}/index.ts`))
  .map((entry) => entry.name)
  .sort();

it('names every domain module once in each of the two lists', () => {
  expect(groups).toHaveLength(2);
  for (const group of groups) {
    expect(modulesIn(group)).toEqual(directories);
    for (const name of directories) expect(group).toContain(`!**/${name}/index.js`);
  }
});
