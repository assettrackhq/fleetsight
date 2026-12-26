import type { DeviceProtocol } from '@routly/contract';
import { eq, sql } from 'drizzle-orm';
import type { Tx } from '../../db/client.js';
import { telemetry, vehicle } from '../../db/schema.js';
import { endWithoutCameras } from './cameraStops.js';

/// A device says what it speaks when its session opens. A Teltonika tracker carries no camera, so its unit loses
/// its channels the moment that is first heard; a unit already known to speak the protocol is left alone. A unit
/// heard speaking another protocol gets that protocol's default sensors, if its own are still a seeded set.
/// The units whose sensors changed over messages stored before this batch, for the caller to recompute once it is
/// committed. `firstHeard` are the idents whose only messages came with it: those are fed with the new sensors.
export async function noteProtocols(
  tx: Tx,
  log: readonly { ident: string; event: string; protocol?: DeviceProtocol }[],
  known: Map<string, string>,
  firstHeard: ReadonlySet<string> = new Set(),
): Promise<string[]> {
  const learned: string[] = [];
  const opening = new Map<string, DeviceProtocol>();
  for (const line of log) {
    if (line.event !== 'session.opened' || !line.protocol) continue;
    const vehicleId = known.get(line.ident);
    if (vehicleId) opening.set(vehicleId, line.protocol);
  }
  for (const [vehicleId, protocol] of opening) {
    const [was] = await tx
      .select({
        ident: vehicle.ident,
        protocol: vehicle.protocol,
        expected: vehicle.expectedProtocol,
        /// Tables named by hand: a select from one table drops them from its columns, and both sides
        /// would then read telemetry's own ident.
        heard: sql<boolean>`exists (select 1 from ${telemetry} where ${telemetry}.ident = ${vehicle}.ident)`,
      })
      .from(vehicle)
      .where(eq(vehicle.id, vehicleId));
    if (!was || was.protocol === protocol) continue;
    const fresh = was.protocol === null && was.expected === null;
    const changed = await learnSensors(tx, vehicleId, protocol, fresh);
    if (changed && was.heard && !firstHeard.has(was.ident)) learned.push(vehicleId);
    const set = protocol === 'teltonika' ? { protocol, cameraChannels: null } : { protocol };
    await tx.update(vehicle).set(set).where(eq(vehicle.id, vehicleId));
    if (protocol === 'teltonika') await endWithoutCameras(tx, vehicleId);
  }
  return learned;
}

/// The unit's sensors become the defaults of `protocol` when they are still a seeded set; true when
/// they changed. A unit `fresh` to any protocol was left out of migration 0041, so its history still
/// holds the names intake gave before: it moves to the raw keys, and sensors not just seeded read them.
export async function learnSensors(
  tx: Tx,
  vehicleId: string,
  protocol: string | null,
  fresh = false,
): Promise<boolean> {
  const done = await tx.execute(
    sql`SELECT app.learn_sensors(org_id, id, ${protocol}) AS changed FROM ${vehicle} WHERE id = ${vehicleId}`,
  );
  const changed = (done as unknown as { rows: { changed: boolean }[] }).rows[0]?.changed === true;
  if (fresh && protocol)
    await tx.execute(sql`SELECT app.rename_params(${vehicleId}, ${protocol}, ${!changed})`);
  return changed;
}
