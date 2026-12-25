// PGlite has one connection: model the committed edit at the locked read rather than waiting for
// its own transaction. Production locks and authorizes the actual row in the same transaction.
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('./templates.js', async () => {
  const actual = await vi.importActual<typeof import('./templates.js')>('./templates.js');
  return { ...actual, lockedTemplate: vi.fn(actual.lockedTemplate) };
});
const { db } = await import('../../db/client.js');
const { commandTemplate, commandTemplateRun, user } = await import('../../db/schema.js');
const { lockedTemplate, runTemplate, TemplatePermissionError, updateTemplate } = await import(
  './index.js'
);

await db.insert(user).values({
  id: 'owner',
  email: 'owner@example.com',
  name: 'Owner',
  role: 'owner',
  passwordHash: 'not used by this domain test',
});
await db.insert(commandTemplate).values({
  id: 'race-template',
  name: 'Morning reboot',
  profile: 'JT board',
  command: 'reboot',
  protocol: 'jt808',
  properties: {},
  revision: 1,
});

afterEach(() => vi.mocked(lockedTemplate).mockClear());

describe('template run authorization', () => {
  it('refuses a changed command when an edit crosses the locked template read', async () => {
    const operator = { id: 'operator', name: 'Operator', role: 'operator' as const };
    vi.mocked(lockedTemplate).mockImplementationOnce(async (tx, id) => {
      const changed = await updateTemplate(
        id,
        {
          name: 'output.set',
          protocol: 'teltonika',
          properties: { index: 1, on: true },
        },
        1,
        { id: 'owner', name: 'Owner' },
      );
      expect(changed).toMatchObject({ revision: 2, command: 'output.set' });
      // The outer transaction has not read or locked anything yet. This committed edit represents
      // the revision that Postgres returns when the template-row lock is acquired after a wait.
      const actual = await vi.importActual<typeof import('./templates.js')>('./templates.js');
      return actual.lockedTemplate(tx, id);
    });
    const running = runTemplate(
      'race-template',
      { kind: 'unit', unitId: 'missing-target' },
      2,
      operator,
    );
    await expect(running).rejects.toBeInstanceOf(TemplatePermissionError);
    await expect(running).rejects.toThrow('not allowed: unit.output');
    expect(
      await db
        .select({ id: commandTemplateRun.id })
        .from(commandTemplateRun)
        .where(eq(commandTemplateRun.templateId, 'race-template')),
    ).toEqual([]);
  });
});
