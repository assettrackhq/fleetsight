import { and, eq } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { db } from '../../db/client.js';
import { type UnitCommandRow, unitCommand } from '../../db/schema.js';
import { askGateway, commandOutcome, driverMessageOutcome } from '../../infra/gateway.js';
import { driverOwnsVehicle } from '../drivers/index.js';

type Change = Partial<typeof unitCommand.$inferInsert>;

/// One attempt spent. Past the last one the command fails and keeps the time it went out.
export function retryOrFail(row: UnitCommandRow, error?: string | null): Change {
  const attempts = row.attempts + 1;
  const state = attempts >= limits.commands.attempts ? 'failed' : 'queued';
  return {
    state,
    attempts,
    ...(state === 'queued' ? { sentAt: null } : {}),
    ...(error === undefined ? {} : { error }),
  };
}

/// Sends a queued command and returns the row as it stands after. A command another sweep or
/// request claimed first is left to it.
export async function deliver(
  row: UnitCommandRow,
  ident: string,
  now = new Date(),
): Promise<UnitCommandRow> {
  if (row.name === 'device.message') {
    const target = row.properties.driverId;
    const stillOwns =
      typeof target === 'string' && target
        ? await driverOwnsVehicle(target, row.vehicleId, now)
        : false;
    if (!stillOwns) {
      const [cancelled] = await db
        .update(unitCommand)
        .set({ state: 'cancelled' })
        .where(and(eq(unitCommand.id, row.id), eq(unitCommand.state, 'queued')))
        .returning();
      if (cancelled) return cancelled;
      const current = (await db.select().from(unitCommand).where(eq(unitCommand.id, row.id)))[0];
      return current ?? row;
    }
  }

  const claimed = await db
    .update(unitCommand)
    .set({ state: 'sent', sentAt: now })
    .where(and(eq(unitCommand.id, row.id), eq(unitCommand.state, 'queued')))
    .returning({ id: unitCommand.id });
  if (claimed.length === 0) {
    const current = (await db.select().from(unitCommand).where(eq(unitCommand.id, row.id)))[0];
    return current ?? row;
  }

  const answer = await askGateway(ident, '/command', {
    name: row.name,
    properties: row.name === 'device.message' ? { text: row.properties.text } : row.properties,
  });
  const outcome =
    row.name === 'device.message'
      ? await driverMessageOutcome(answer)
      : await commandOutcome(answer);
  const change: Change =
    outcome.kind === 'answered'
      ? {
          state: 'answered',
          reply: outcome.text,
          rttMs: outcome.rttMs,
          error: null,
          answeredAt: now,
        }
      : outcome.kind === 'offline'
        ? { state: 'queued', sentAt: null }
        : outcome.kind === 'refused'
          ? { state: 'failed', error: outcome.error }
          : retryOrFail(row, outcome.error);
  // Only the attempt this call claimed is closed: a sweep that took it back as stuck, or an
  // output switch that superseded it meanwhile, has the last word.
  const [saved] = await db
    .update(unitCommand)
    .set(change)
    .where(
      and(eq(unitCommand.id, row.id), eq(unitCommand.state, 'sent'), eq(unitCommand.sentAt, now)),
    )
    .returning();
  if (saved) return saved;
  const current = (await db.select().from(unitCommand).where(eq(unitCommand.id, row.id)))[0];
  return current ?? row;
}
