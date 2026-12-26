import { can, type Role, type UnitCommand, type UnitCommandBody } from '@routly/contract';
import { and, count, desc, eq, inArray, sql } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { db } from '../../db/client.js';
import { type UnitCommandRow, unitCommand, vehicle } from '../../db/schema.js';
import { gatewayConfigured } from '../../infra/gateway.js';
import { newId } from '../../infra/id.js';
import { atomically, lockKey } from '../core/index.js';
import { deliver } from './deliver.js';

/// The recipient ID is dispatch metadata, not public command history: every role may read the
/// history, while driver records and their display notes need drivers.read. API keys omit the role.
function visibleProperties(row: UnitCommandRow, role?: Role): UnitCommandRow['properties'] {
  if (row.name !== 'device.message') return row.properties;
  const visible = { ...row.properties };
  delete visible.driverId;
  if (role === undefined || !can(role, 'drivers.read')) delete visible.text;
  return visible;
}

export function commandAnswer(row: UnitCommandRow, role?: Role): UnitCommand {
  return {
    id: row.id,
    vehicleId: row.vehicleId,
    name: row.name,
    properties: visibleProperties(row, role),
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
  by: { id: string; name: string; role?: Role } | null,
  now = new Date(),
  templateTargetId?: string,
): Promise<UnitCommand | null> {
  const found = (
    await db
      .select({ connected: vehicle.connected, ident: vehicle.ident })
      .from(vehicle)
      .where(eq(vehicle.id, vehicleId))
  )[0];
  if (!found) return null;
  const properties = 'properties' in body ? body.properties : {};
  /// Locked per output, so of two switches at once the later one cancels the earlier.
  const [row] = await atomically(async () => {
    if (body.name === 'output.set') {
      await lockKey(`output:${vehicleId}:${body.properties.index}`);
      await supersede(vehicleId, body.properties.index);
    }
    return await db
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
        templateTargetId,
        createdAt: now,
        expiresAt: new Date(now.getTime() + limits.commands.ttl),
      })
      .returning();
  });
  const made = row!;

  if (gatewayConfigured() && found.connected) {
    return commandAnswer(await deliver(made, found.ident, now), by?.role);
  }
  return commandAnswer(made, by?.role);
}

/// Only the latest wish for an output counts: an older switch of the same output still waiting
/// would otherwise run after it once the unit dials in, and leave the output the wrong way round.
/// One already on its way is cancelled too, so an offline answer cannot put it back in the queue.
async function supersede(vehicleId: string, index: number): Promise<void> {
  await db
    .update(unitCommand)
    .set({ state: 'cancelled' })
    .where(
      and(
        eq(unitCommand.vehicleId, vehicleId),
        inArray(unitCommand.state, ['queued', 'sent']),
        eq(unitCommand.name, 'output.set'),
        sql`${unitCommand.properties}->>'index' = ${String(index)}`,
      ),
    );
}

/// Newest first, a page at a time.
export async function listCommands(
  vehicleId: string,
  window: { offset: number; limit: number },
  role?: Role,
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
  return { commands: rows.map((row) => commandAnswer(row, role)), total: counted?.n ?? 0 };
}
