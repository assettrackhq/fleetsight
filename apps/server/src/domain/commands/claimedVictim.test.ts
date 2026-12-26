import { type and, eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';
import type { Db } from '../../db/client.js';

// A sweep claims the oldest command after a send has read the full queue and before it removes that
// command: one connection cannot race, so the claim is slipped in right ahead of the removal.
vi.mock('../../db/client.js', async () => {
  const actual = await vi.importActual<typeof import('../../db/client.js')>('../../db/client.js');
  const { unitCommand } = await import('../../db/schema.js');
  const removal = (change: { error?: string }) => ({
    where: (which: ReturnType<typeof and>) => ({
      returning: async () => {
        if (change.error === 'queue full')
          await actual.db
            .update(unitCommand)
            .set({ state: 'sent', sentAt: new Date() })
            .where(eq(unitCommand.id, 'waits-0'));
        return await actual.db.update(unitCommand).set(change).where(which).returning();
      },
    }),
  });
  return {
    ...actual,
    db: new Proxy(actual.db, {
      get: (target, property) =>
        property === 'update' ? () => ({ set: removal }) : Reflect.get(target, property, target),
    }) as Db,
  };
});

import { audit, unitCommand, vehicle } from '../../db/schema.js';
import { enqueueCommand, listCommands } from './index.js';

const { db } = await import('../../db/client.js');

it('leaves a command alone that a sweep claims while a send is about to drop it', async () => {
  await db.insert(vehicle).values({ id: 'claimed', ident: 'claimed', name: 'Van' });
  await db.insert(unitCommand).values(
    Array.from({ length: 10 }, (_, index) => ({
      id: `waits-${index}`,
      vehicleId: 'claimed',
      name: 'reboot' as const,
      createdAt: new Date(Date.now() - (10 - index) * 1000),
    })),
  );
  await enqueueCommand('claimed', { name: 'reboot' }, null);
  const { commands, waiting } = await listCommands('claimed', { offset: 0, limit: 50 });
  expect(commands.find((one) => one.id === 'waits-0')).toMatchObject({
    state: 'sent',
    error: null,
  });
  expect(waiting).toHaveLength(10);
  expect(await db.select().from(audit)).toEqual([]);
});
