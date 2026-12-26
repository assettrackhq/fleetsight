import { and, eq, inArray, notExists, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { limits } from '../../config/limits.js';
import { db } from '../../db/client.js';
import { type UnitCommandRow, unitCommand } from '../../db/schema.js';
import { askCommand, commandOutcome, driverMessageOutcome } from '../../infra/gateway.js';
import { driverOwnsVehicle } from '../drivers/index.js';

type Change = Partial<typeof unitCommand.$inferInsert>;

/// A command goes out only when the unit has none on its way and none that has waited longer.
export function nextInLine() {
  const other = alias(unitCommand, 'other');
  return notExists(
    db
      .select({ id: other.id })
      .from(other)
      .where(
        and(
          eq(other.vehicleId, unitCommand.vehicleId),
          inArray(other.state, ['queued', 'sent']),
          or(
            eq(other.state, 'sent'),
            sql`(${other.createdAt}, ${other.id}) < (${unitCommand.createdAt}, ${unitCommand.id})`,
          ),
        ),
      ),
  );
}

/// One attempt spent. Past the last one the command fails and keeps the time it went out.
export function retryOrFail(row: UnitCommandRow, error?: string | null): Change {
  const attempts = row.attempts + 1;
  if (attempts < limits.commands.attempts)
    return { state: 'queued', attempts, sentAt: null, ...(error === undefined ? {} : { error }) };
  const tries = attempts === 1 ? '1 try' : `${attempts} tries`;
  return { state: 'failed', attempts, error: `No answer after ${tries}` };
}

/// Sends a queued command when it is the next in line and returns the row as it stands after. One
/// that another sweep or request claimed first, or that waits behind another, is left as it is.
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
        .set({ state: 'cancelled', error: 'the driver no longer drives this unit' })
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
    .where(and(eq(unitCommand.id, row.id), eq(unitCommand.state, 'queued'), nextInLine()))
    .returning({ id: unitCommand.id });
  if (claimed.length === 0) {
    const current = (await db.select().from(unitCommand).where(eq(unitCommand.id, row.id)))[0];
    return current ?? row;
  }

  const answer = await askCommand(ident, {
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
