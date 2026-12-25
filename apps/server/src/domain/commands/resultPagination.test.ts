// List pagination must not fetch a whole fleet for every run, or forget an older run's targets.
import { describe, expect, it } from 'vitest';

const { db } = await import('../../db/client.js');
const { limits } = await import('../../config/limits.js');
const { commandTemplate, commandTemplateRun, commandTemplateTarget } = await import(
  '../../db/schema.js'
);
const { templateResults, templateRun } = await import('./index.js');

await db.insert(commandTemplate).values({
  id: 'paged-template',
  name: 'Morning reboot',
  profile: 'JT board',
  command: 'reboot',
  protocol: 'jt808',
  properties: {},
  revision: 1,
});
let batch = 0;
async function addRun() {
  const index = batch++;
  await db.insert(commandTemplateRun).values({
    id: `paged-run-${index}`,
    templateId: 'paged-template',
    templateName: 'Morning reboot',
    profile: 'JT board',
    templateRevision: 1,
    unitIds: [`paged-unit-${index}-0`, `paged-unit-${index}-1`],
    command: 'reboot',
    protocol: 'jt808',
    properties: {},
    createdAt: new Date(index * 1000),
  });
  const values = Array.from({ length: 2 }, (_, target) => ({
    id: `paged-target-${index}-${target}`,
    runId: `paged-run-${index}`,
    unitId: `paged-unit-${index}-${target}`,
    unitName: `Unit ${index}, ${target}`,
    protocol: 'jt808' as const,
    compatible: false,
    refusal: 'No command was sent for this test.',
  }));
  await db.insert(commandTemplateTarget).values(values);
}

await addRun();
await addRun();

describe('template result pages', () => {
  it('fetches one run, but an explicitly opened older run is never forgotten', async () => {
    const newest = await templateResults('paged-template', 1, 1);
    expect(newest.total).toBe(2);
    expect(newest.runs[0]?.id).toBe('paged-run-1');
    expect(newest.runs[0]?.targets).toHaveLength(2);

    await addRun();
    const listed = await templateResults('paged-template', 3, 1);
    expect(listed.runs[0]?.id).toBe('paged-run-0');
    expect(listed.runs[0]?.targets).toHaveLength(2);
    const selected = await templateResults('paged-template', 1, 1, 'paged-run-0');
    expect(selected.runs).toHaveLength(1);
    expect(selected.runs[0]?.targets).toHaveLength(1);
    expect((await templateRun('paged-run-1'))?.targets).toHaveLength(2);
    expect(
      (await templateResults(undefined, 1, limits.commandTemplateResults, 'paged-run-1')).pageSize,
    ).toBe(limits.commandTemplateResults);
  });

  it('keeps every target reachable with its own page size and total', async () => {
    const page = await templateResults('paged-template', 2, 1, 'paged-run-1');
    expect(page.total).toBe(2);
    expect(page.runs[0]?.targets).toHaveLength(1);
    expect(page.runs[0]?.targets[0]?.unitId).toBe('paged-unit-1-1');
  });
});
