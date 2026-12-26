import type { CommandName, Role, UnitCommand } from '@routly/contract';
import { and, eq } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { unitCommand } from '../../db/schema.js';
import { commandAnswer, withTemplates } from './queue.js';

/// A command can be withdrawn only while it waits: once sent, the device may already have done it.
/// Withdrawing needs the same right as sending, or an operator could undo an owner's immobiliser.
export async function cancelCommand(
  vehicleId: string,
  id: string,
  allowed: (name: CommandName) => boolean,
  by: string,
  role?: Role,
): Promise<UnitCommand | 'missing' | 'not_queued' | { refused: CommandName }> {
  const mine = and(eq(unitCommand.id, id), eq(unitCommand.vehicleId, vehicleId));
  const found = (await db.select({ name: unitCommand.name }).from(unitCommand).where(mine))[0];
  if (!found) return 'missing';
  if (!allowed(found.name)) return { refused: found.name };
  const taken = await db
    .update(unitCommand)
    .set({ state: 'cancelled', removedByName: by })
    .where(and(mine, eq(unitCommand.state, 'queued')))
    .returning();
  const [row] = await withTemplates(taken);
  return row ? commandAnswer(row, role) : 'not_queued';
}
