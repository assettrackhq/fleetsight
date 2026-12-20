// Holds the MCP surface to @fleetsight/contract in every direction: a tool the contract names
// and nothing serves, a handler no row names, a write filed as a read, and a tool missing from the
// skill document or miscounted in the README all fail here. `SERVED` drops a tool without a
// handler silently, which is why the first test exists at all.

import { readFileSync } from 'node:fs';
import { MCP_TOOLS } from '@fleetsight/contract';
import { expect, it } from 'vitest';

const { READS } = await import('./tools/index.js');
const { WRITES } = await import('./writes/index.js');

const named = MCP_TOOLS.map((tool) => tool.name);

it('serves every tool the contract names', () => {
  const unserved = named.filter((name) => !(name in READS) && !(name in WRITES)).sort();
  expect(unserved).toEqual([]);
});

it('names every tool it serves', () => {
  const handlers = [...Object.keys(READS), ...Object.keys(WRITES)];
  expect(handlers.filter((name) => !named.includes(name)).sort()).toEqual([]);
});

it('files each tool on the side that holds its handler', () => {
  for (const tool of MCP_TOOLS)
    expect(tool.name in WRITES, `${tool.name} writes: ${tool.writes}`).toBe(tool.writes);
});

/// `guard()` refuses any key an action outside `KEY_ACTIONS`, so a tool asking for one is served to nobody.
it('asks only for actions a key may hold', async () => {
  const { KEY_ACTIONS } = await import('@fleetsight/contract');
  for (const tool of MCP_TOOLS)
    if (tool.action !== null) expect(KEY_ACTIONS, tool.name).toContain(tool.action);
});

it('shows every tool in the skill an agent installs', () => {
  const skill = readFileSync('../../plugin/skills/fleetsight/SKILL.md', 'utf8');
  /// The first cell of the table is its own heading, `name`, and not a tool.
  const listed = [...skill.matchAll(/^\| (\w+)\s+\|/gm)].map((m) => m[1]!).slice(1);
  expect(named.filter((name) => !listed.includes(name)).sort()).toEqual([]);
  expect(listed.filter((name) => !named.includes(name)).sort()).toEqual([]);
});

/// The badge and the sentence under it both say the number out in words, so a tool added without
/// touching them leaves the front page wrong.
it('counts the tools the way the README says', () => {
  const readme = readFileSync('../../README.md', 'utf8');
  const words = [
    'twenty',
    'twenty-one',
    'twenty-two',
    'twenty-three',
    'twenty-four',
    'twenty-five',
    'twenty-six',
    'twenty-seven',
    'twenty-eight',
    'twenty-nine',
    'thirty',
    'thirty-one',
    'thirty-two',
    'thirty-three',
    'thirty-four',
    'thirty-five',
    'thirty-six',
    'thirty-seven',
    'thirty-eight',
    'thirty-nine',
    'forty',
    'forty-one',
    'forty-two',
    'forty-three',
    'forty-four',
    'forty-five',
    'forty-six',
    'forty-seven',
    'forty-eight',
    'forty-nine',
    'fifty',
    'fifty-one',
    'fifty-two',
  ];
  const word = words[MCP_TOOLS.length - 20];
  expect(word, `no word for ${MCP_TOOLS.length} tools`).toBeDefined();
  expect(readme).toContain(`MCP-${MCP_TOOLS.length}%20tools`);
  expect(readme).toContain(`with ${word} tools`);
  expect(readFileSync('../../plugin/README.md', 'utf8')).toContain(`the ${word} tools`);
  expect(readFileSync('../../plugin/clients/claude-code.md', 'utf8')).toContain(
    `its ${word} tools`,
  );
});
