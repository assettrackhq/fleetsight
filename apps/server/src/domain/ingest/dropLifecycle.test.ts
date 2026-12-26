// The file cleanup intent belongs to the same transaction as the decision that makes the owner go.
import { afterEach, expect, it, vi } from 'vitest';
import type { Tx } from '../../db/client.js';
import { db } from '../../db/client.js';
import { media, pendingFileDrop, recording, vehicle } from '../../db/schema.js';
import { deps } from '../../ports/index.js';

afterEach(() => vi.restoreAllMocks());

async function stopsAfterIntent(key: string, act: () => Promise<unknown>) {
  // The proxy has no own properties to spy on; its method resolves here on each call.
  const database = deps().database.db;
  const transaction = database.transaction.bind(database) as <T>(
    callback: (tx: Tx) => Promise<T>,
  ) => Promise<T>;
  let inside = false;
  vi.spyOn(database, 'transaction').mockImplementationOnce(
    <T>(callback: (tx: Tx) => Promise<T>): Promise<T> =>
      transaction(async (tx) => {
        await callback(tx);
        expect(await tx.select().from(pendingFileDrop)).toMatchObject([{ storageKey: key }]);
        inside = true;
        throw new Error('process stops after the decision, before commit');
      }),
  );
  await expect(act()).rejects.toThrow('process stops after the decision');
  expect(inside).toBe(true);
  expect(await db.select().from(pendingFileDrop)).toEqual([]);
}

it('records a discarded clip deletion before apply commits', async () => {
  const startedAt = new Date();
  await db
    .insert(vehicle)
    .values([{ id: 'discarded-vehicle', ident: 'discarded-camera', name: 'Discarded' }]);
  await db.insert(recording).values([
    {
      id: 'discarded-recording',
      vehicleId: 'discarded-vehicle',
      ident: 'discarded-camera',
      startedAt,
      discarded: true,
    },
  ]);
  vi.spyOn(deps().media, 'remove').mockRejectedValue(new Error('must not run before rollback'));
  await stopsAfterIntent('discarded.mp4', () =>
    db.transaction(async () => {
      const { apply } = await import('./index.js');
      await apply({
        media: [
          {
            ident: 'discarded-camera',
            key: 'discarded',
            kind: 'live_record',
            startedAt: startedAt.toISOString(),
            storageKey: 'discarded.mp4',
          },
        ],
      } as never);
    }),
  );
  expect(await db.select().from(media)).toEqual([]);
});
