// Shared HTTP write for one driver or a current group; audits snapshots and outcomes but never text or PII.
import type { Context } from 'hono';
import { type DriverScope, messageDrivers } from '../domain/drivers/index.js';
import { audited, bodyOf, senderOf, type Vars } from './kit.js';

export async function postDriverMessage(c: Context<Vars>, scope: DriverScope, target: string) {
  const body = await bodyOf<{ text?: unknown }>(c);
  const sent = await messageDrivers(scope, body.text, senderOf(c));
  if ('error' in sent) return c.json({ error: sent.error }, 400);
  await audited(
    c,
    scope.driverGroupIds?.length ? 'driver-groups.message' : 'drivers.message',
    target,
    {
      selected: sent.results
        .filter((one) => one.current)
        .map((one) => ({ driverId: one.driverId, vehicleId: one.current?.vehicleId })),
      results: sent.results.map(({ driverId, outcome, error, delivery }) => ({
        driverId,
        outcome,
        error,
        delivery,
      })),
      payloadBytes: sent.payloadBytes,
    },
  );
  return c.json(sent);
}
