import type { UnitCommand, UnitCommandBody } from '@fleetsight-core/contract';
import { desc, eq } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { db } from '../../db/client.js';
import { type UnitCommandRow, unitCommand, vehicle } from '../../db/schema.js';
import { gatewayConfigured } from '../../infra/gateway.js';
import { newId } from '../../infra/id.js';
import { deliver } from './deliver.js';

export function commandAnswer(row: UnitCommandRow): UnitCommand {
  return {
    id: row.id,
    vehicleId: row.vehicleId,
    name: row.name,
    properties: row.properties,
    state: row.state,
    attempts: row.attempts,
    reply: row.reply,
    error: row.error,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    sentAt: row.sentAt?.toISOString() ?? null,
    answeredAt: row.answeredAt?.toISOString() ?? null,
  };
}

export async function enqueueCommand(
  vehicleId: string,
  body: UnitCommandBody,
  now = new Date(),
): Promise<UnitCommand> {
  const properties: Record<string, unknown> =
    'properties' in body ? (body.properties as Record<string, unknown>) : {};
  const [row] = await db
    .insert(unitCommand)
    .values({
      id: newId(),
      vehicleId,
      name: body.name,
      properties,
      state: 'queued',
      attempts: 0,
      expiresAt: new Date(now.getTime() + limits.commands.ttl),
    })
    .returning();
  const made = row!;

  if (gatewayConfigured()) {
    const found = (
      await db
        .select({ connected: vehicle.connected, ident: vehicle.ident })
        .from(vehicle)
        .where(eq(vehicle.id, vehicleId))
    )[0];
    if (found?.connected) {
      await deliver(made, found.ident, now);
      const fresh = (await db.select().from(unitCommand).where(eq(unitCommand.id, made.id)))[0];
      return commandAnswer(fresh ?? made);
    }
  }
  return commandAnswer(made);
}

export async function listCommands(vehicleId: string): Promise<UnitCommand[]> {
  const rows = await db
    .select()
    .from(unitCommand)
    .where(eq(unitCommand.vehicleId, vehicleId))
    .orderBy(desc(unitCommand.createdAt), desc(unitCommand.id))
    .limit(limits.commands.list);
  return rows.map(commandAnswer);
}
