// Which lanes a gateway batch holds, and the ident ownership they were taken for: the units the batch
// names and the units its pulls belong to, plus the claim lane of every ident no unit holds yet.
// Ownership is checked again inside the turn, so a claim, rekey, restore or delete/recreate that
// changes it makes the batch ask again with the lanes of the new owner.
import type { IngestBatch } from '@routly/contract';
import { inArray } from 'drizzle-orm';
import { identLane, unitLane } from '../../adapters/engine/index.js';
import { db } from '../../db/client.js';
import { sdRequest, vehicle } from '../../db/schema.js';
import { unitsOf } from './owners.js';

/// Each ident a batch names, mapped to the unit that holds it, or null when none does.
export type Owners = Map<string, string | null>;

export async function requestsOn(requests: string[]): Promise<{ id: string }[]> {
  return requests.length
    ? await db
        .select({ id: sdRequest.vehicleId })
        .from(sdRequest)
        .where(inArray(sdRequest.id, requests))
    : [];
}

/// The owners of these idents as the database has them now.
export async function ownersNow(idents: string[]): Promise<Owners> {
  const found = new Map<string, string>();
  if (idents.length)
    for (const row of await db
      .select({ id: vehicle.id, ident: vehicle.ident })
      .from(vehicle)
      .where(inArray(vehicle.ident, idents)))
      found.set(row.ident, row.id);
  return new Map(idents.map((ident) => [ident, found.get(ident) ?? null]));
}

export function sameOwners(a: Owners, b: Owners): boolean {
  if (a.size !== b.size) return false;
  for (const [ident, id] of a) if (!b.has(ident) || b.get(ident) !== id) return false;
  return true;
}

export async function batchLanes(batch: IngestBatch): Promise<{ lanes: string[]; owners: Owners }> {
  const owners = await ownersNow(unitsOf(batch));
  const lanes: string[] = [];
  for (const [ident, id] of owners) lanes.push(id ? unitLane(id) : identLane(ident));
  const requests = [...(batch.uploads ?? []), ...(batch.media ?? [])]
    .map((row) => (row as { requestId?: unknown }).requestId)
    .filter((id): id is string => typeof id === 'string');
  for (const row of await requestsOn(requests)) lanes.push(unitLane(row.id));
  return { lanes, owners };
}
