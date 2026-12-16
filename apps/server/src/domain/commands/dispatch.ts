import { and, asc, eq, lt, lte } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { columns, db } from '../../db/client.js';
import { unitCommand, vehicle } from '../../db/schema.js';
import { gatewayConfigured } from '../../infra/gateway.js';
import { deliver } from './deliver.js';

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
      and(
        eq(unitCommand.state, 'sent'),
        lt(unitCommand.sentAt, new Date(now.getTime() - 2 * limits.gateway.deadline)),
      ),
    );
  let failed = 0;
  for (const row of stuck) {
    const attempts = row.attempts + 1;
    const gaveUp = attempts >= limits.commands.attempts;
    await db
      .update(unitCommand)
      .set({ state: gaveUp ? 'failed' : 'queued', attempts, sentAt: null })
      .where(eq(unitCommand.id, row.id));
    if (gaveUp) failed += 1;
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
    const state = await deliver(row, ident, now);
    if (state === 'failed') failed += 1;
  }

  return { sent, expired, failed };
}
