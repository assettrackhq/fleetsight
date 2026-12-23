import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

await import('../db/client.js');
const { WRITES } = await import('./writes/index.js');

/// Every JSON block in the skill an agent is told to copy has to parse and run through the tool it
/// shows; a field key that does not exist reads as a working example and is refused on first use.
it('runs the calls the skill shows as examples', async () => {
  const skill = readFileSync('../../plugin/skills/routly/SKILL.md', 'utf8');
  const blocks = [...skill.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => JSON.parse(m[1]!));
  expect(blocks.length).toBeGreaterThan(0);
  for (const call of blocks) {
    const tool = Object.hasOwn(call, 'definition') ? 'save_dashboard' : 'run_report';
    const answer = await WRITES[tool]!.run(call, { key: null } as never);
    expect(answer.structuredContent).not.toMatchObject({ code: 'bad_request' });
    expect(answer.isError).toBeUndefined();
  }
});
