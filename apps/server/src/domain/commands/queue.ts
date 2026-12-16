import type { UnitCommand, UnitCommandBody } from '@fleetsight-core/contract';
import { count, desc, eq } from 'drizzle-orm';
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
    askedBy: row.askedByName,
    reply: row.reply,
    error: row.error,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    sentAt: row.sentAt?.toISOString() ?? null,
    answeredAt: row.answeredAt?.toISOString() ?? null,
    rttMs: row.rttMs,
  };
}

export async function enqueueCommand(
  vehicleId: string,
  body: UnitCommandBody,
  by: { id: string; name: string } | null,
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
      askedBy: by?.id ?? null,
      askedByName: by?.name ?? null,
      createdAt: now,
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

/// Newest first, a page at a time.
export async function listCommands(
  vehicleId: string,
  window: { offset: number; limit: number },
): Promise<{ commands: UnitCommand[]; total: number }> {
  const mine = eq(unitCommand.vehicleId, vehicleId);
  const [rows, [counted]] = await Promise.all([
    db
      .select()
      .from(unitCommand)
      .where(mine)
      .orderBy(desc(unitCommand.createdAt), desc(unitCommand.id))
      .offset(window.offset)
      .limit(window.limit),
    db.select({ n: count() }).from(unitCommand).where(mine),
  ]);
  return { commands: rows.map(commandAnswer), total: counted?.n ?? 0 };
}
