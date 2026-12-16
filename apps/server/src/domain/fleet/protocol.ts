import type { DeviceProtocol } from '@fleetsight-core/contract';
import { and, eq, sql } from 'drizzle-orm';
import type { Tx } from '../../db/client.js';
import { vehicle } from '../../db/schema.js';

/// A device says what it speaks when its session opens. A Teltonika tracker carries no camera, so its unit loses
/// its channels the moment that is first heard; a unit already known to speak the protocol is left alone.
export async function noteProtocols(
  tx: Tx,
  log: readonly { ident: string; event: string; protocol?: DeviceProtocol }[],
  known: Map<string, string>,
): Promise<void> {
  const opening = new Map<string, DeviceProtocol>();
  for (const line of log) {
    if (line.event !== 'session.opened' || !line.protocol) continue;
    const vehicleId = known.get(line.ident);
    if (vehicleId) opening.set(vehicleId, line.protocol);
  }
  for (const [vehicleId, protocol] of opening) {
    const set = protocol === 'teltonika' ? { protocol, cameraChannels: null } : { protocol };
    await tx
      .update(vehicle)
      .set(set)
      .where(and(eq(vehicle.id, vehicleId), sql`${vehicle.protocol} IS DISTINCT FROM ${protocol}`));
  }
}
