import type { UnitCommand } from '@fleetsight/contract';
import { and, eq } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { unitCommand } from '../../db/schema.js';
import { commandAnswer } from './queue.js';

/// A command can be withdrawn only while it waits: once sent, the device may already have done it.
export async function cancelCommand(
  vehicleId: string,
  id: string,
): Promise<UnitCommand | 'missing' | 'not_queued'> {
  const mine = and(eq(unitCommand.id, id), eq(unitCommand.vehicleId, vehicleId));
  const [row] = await db
    .update(unitCommand)
    .set({ state: 'cancelled' })
    .where(and(mine, eq(unitCommand.state, 'queued')))
    .returning();
  if (row) return commandAnswer(row);
  const found = await db.select({ id: unitCommand.id }).from(unitCommand).where(mine);
  return found.length === 0 ? 'missing' : 'not_queued';
}
