import { eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';

// A command is committed before its target link. Fail only that update; its command backlink must
// still make the genuinely queued command visible through the later result read.
vi.mock('../../db/client.js', async () => {
  const actual = await vi.importActual<typeof import('../../db/client.js')>('../../db/client.js');
  const { commandTemplateTarget } = await import('../../db/schema.js');
  return {
    ...actual,
    db: new Proxy(actual.db, {
      get: (target, property) => {
        if (property !== 'update') return Reflect.get(target, property, target);
        return (table: typeof commandTemplateTarget) => {
          if (table === commandTemplateTarget)
            return {
              set: (partial: { commandId?: string | null }) => {
                if (partial.commandId) throw new Error('injected target-link failure');
                return target.update(table);
              },
            };
          return target.update(table as never);
        };
      },
    }),
  };
});

import { unitCommand, user, vehicle } from '../../db/schema.js';
import { runTemplate, saveTemplate, templateResults } from './index.js';

const { db } = await import('../../db/client.js');
const actor = { id: 'owner', name: 'Owner', role: 'owner' as const };

it('retains a queued command when its result-link update throws', async () => {
  await db.insert(user).values({
    id: actor.id,
    name: 'Owner',
    email: 'owner@example.com',
    role: 'owner',
    passwordHash: 'unused-by-this-domain-test',
  });
  await db.insert(vehicle).values({
    id: 'linked-tel',
    ident: 'linked-tel',
    name: 'Tel Truck',
    protocol: 'teltonika',
    model: 'FMB920',
  });
  const template = await saveTemplate(
    { name: 'reboot', protocol: 'teltonika', profile: 'FMB920', templateName: 'Linked reboot' },
    { ...actor },
  );
  await runTemplate(template.id, { kind: 'unit', unitId: 'linked-tel' }, 1, actor);
  const commands = await db
    .select()
    .from(unitCommand)
    .where(eq(unitCommand.vehicleId, 'linked-tel'));
  expect(commands).toHaveLength(1);
  const found = await templateResults(template.id, 1, 50);
  const targets = await templateResults(undefined, 1, 50, found.runs[0]!.id);
  expect(targets).toMatchObject({
    total: 1,
    runs: [
      {
        targets: [{ state: 'queued', commandId: commands[0]?.id, refusal: null, compatible: true }],
      },
    ],
  });
});
