import { and, asc, eq, lt } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { columns, db } from '../../db/client.js';
import { unitCommand, vehicle } from '../../db/schema.js';
import { gatewayConfigured } from '../../infra/gateway.js';
import { deliver, nextInLine, retryOrFail } from './deliver.js';

export async function dispatchCommands(
  now = new Date(),
): Promise<{ sent: number; failed: number }> {
  const stuck = await db
    .select(columns(unitCommand))
    .from(unitCommand)
    .where(
      and(
        eq(unitCommand.state, 'sent'),
        lt(unitCommand.sentAt, new Date(now.getTime() - limits.commands.stuckAfter)),
      ),
    );
  let failed = 0;
  for (const row of stuck) {
    const change = retryOrFail(row);
    // The attempt it saw, still unanswered: an answer that landed after the select stands.
    const taken = await db
      .update(unitCommand)
      .set(change)
      .where(
        and(
          eq(unitCommand.id, row.id),
          eq(unitCommand.state, 'sent'),
          eq(unitCommand.sentAt, row.sentAt!),
        ),
      )
      .returning({ id: unitCommand.id });
    if (taken.length > 0 && change.state === 'failed') failed += 1;
  }

  if (!gatewayConfigured()) return { sent: 0, failed };

  /// Only the head of each unit's queue counts towards `perRun`, so a unit that never takes its
  /// commands holds one place of a sweep and not all of them.
  const heads = await db
    .select({ ...columns(unitCommand), ident: vehicle.ident })
    .from(unitCommand)
    .innerJoin(vehicle, eq(vehicle.id, unitCommand.vehicleId))
    .where(and(eq(unitCommand.state, 'queued'), eq(vehicle.connected, true), nextInLine()))
    .orderBy(asc(unitCommand.createdAt), asc(unitCommand.id))
    .limit(limits.commands.perRun);

  let sent = 0;
  for (const { ident, ...row } of heads) {
    const after = await deliver(row, ident, now);
    if (after.state === 'cancelled') continue;
    sent += 1;
    if (after.state === 'failed') failed += 1;
  }

  return { sent, failed };
}
