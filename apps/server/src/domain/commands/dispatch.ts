import { and, asc, eq, lt, lte, or } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { columns, db } from '../../db/client.js';
import { unitCommand, vehicle } from '../../db/schema.js';
import { gatewayConfigured } from '../../infra/gateway.js';
import { deliver, retryOrFail } from './deliver.js';

export async function dispatchCommands(
  now = new Date(),
): Promise<{ sent: number; expired: number; failed: number }> {
  const gone = await db
    .update(unitCommand)
    .set({ state: 'expired' })
    .where(and(eq(unitCommand.state, 'queued'), lte(unitCommand.expiresAt, now)))
    .returning({ id: unitCommand.id });
  const expired = gone.length;

  const stuck = await db
    .select(columns(unitCommand))
    .from(unitCommand)
    .where(
      or(
        and(
          eq(unitCommand.state, 'sent'),
          lt(unitCommand.sentAt, new Date(now.getTime() - limits.commands.stuckAfter)),
        ),
        // A failed attempt is terminal. It is inspected, never silently made queued again.
        eq(unitCommand.state, 'failed'),
      ),
    )
    .limit(limits.commands.perRun);
  let failed = 0;
  for (const row of stuck) {
    const change = row.state === 'failed' ? { state: 'failed' as const } : retryOrFail(row);
    // The attempt it saw, still unanswered: an answer that landed after the select stands.
    const taken = await db
      .update(unitCommand)
      .set(change)
      .where(
        and(
          eq(unitCommand.id, row.id),
          eq(unitCommand.state, row.state),
          eq(unitCommand.sentAt, row.sentAt!),
        ),
      )
      .returning({ id: unitCommand.id });
    if (taken.length > 0 && change.state === 'failed') failed += 1;
  }

  if (!gatewayConfigured()) return { sent: 0, expired, failed };

  const queue = await db
    .select({ ...columns(unitCommand), ident: vehicle.ident })
    .from(unitCommand)
    .innerJoin(vehicle, eq(vehicle.id, unitCommand.vehicleId))
    .where(and(eq(unitCommand.state, 'queued'), eq(vehicle.connected, true)))
    .orderBy(asc(unitCommand.createdAt), asc(unitCommand.id))
    .limit(limits.commands.perRun);

  let sent = 0;
  const seen = new Set<string>();
  for (const { ident, ...row } of queue) {
    if (seen.has(row.vehicleId)) continue;
    seen.add(row.vehicleId);
    sent += 1;
    if ((await deliver(row, ident, now)).state === 'failed') failed += 1;
  }

  return { sent, expired, failed };
}
