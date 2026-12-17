// One gateway serves every organisation of the install, so a batch can speak of units of several:
// the queue takes it as one row per organisation, each applied as that one's.

import type { IngestBatch } from '@fleetsight/contract';
import { inArray } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { acrossOrgs } from '../../db/org.js';
import { sdRequest, vehicle } from '../../db/schema.js';
import { log } from '../../infra/log.js';
import { deps } from '../../ports/index.js';

const PARTS = ['positions', 'events', 'media', 'health', 'usage', 'log'] as const;

export function unitsOf(batch: IngestBatch): string[] {
  const units = new Set<string>();
  for (const part of PARTS) for (const one of batch[part] ?? []) units.add(one.ident);
  return [...units];
}

const requestOf = (upload: unknown): string | undefined => {
  const id = (upload as { requestId?: unknown } | null)?.requestId;
  return typeof id === 'string' ? id : undefined;
};

/**
 * The batch cut into the part each organisation owns: a unit's rows go where its vehicle is, a
 * verdict on a card pull where the pull was asked. A camera nobody has fitted to a vehicle yet goes
 * to the install's own organisation; an install serving several, or one that drops unclaimed
 * devices, drops its rows.
 */
// note: a dropped clip's file stays in the gateway's store with no row pointing at it, so nothing
// removes it; holding such rows until the camera is fitted would need a table of their own.
export async function splitByOrg(batch: IngestBatch): Promise<Map<string, IngestBatch>> {
  const idents = unitsOf(batch);
  const requests = (batch.uploads ?? []).map(requestOf).filter((id) => id !== undefined);
  const ownerOfUnit = new Map<string, string>();
  const ownerOfRequest = new Map<string, string>();
  if (idents.length)
    for (const row of await acrossOrgs(() =>
      db
        .select({ ident: vehicle.ident, org: vehicle.orgId })
        .from(vehicle)
        .where(inArray(vehicle.ident, idents)),
    ))
      ownerOfUnit.set(row.ident, row.org);
  if (requests.length)
    for (const row of await acrossOrgs(() =>
      db
        .select({ id: sdRequest.id, org: sdRequest.orgId })
        .from(sdRequest)
        .where(inArray(sdRequest.id, requests)),
    ))
      ownerOfRequest.set(row.id, row.org);

  const fallback = deps().dropUnclaimed ? undefined : deps().org;
  const parts = new Map<string, IngestBatch>();
  const add = (org: string, key: (typeof PARTS)[number] | 'uploads', item: unknown) => {
    let part = parts.get(org);
    if (!part) {
      part = { gateway: batch.gateway, sentAt: batch.sentAt };
      parts.set(org, part);
    }
    const list = (part[key] ?? []) as unknown[];
    list.push(item);
    part[key] = list as never;
  };
  const dropped = new Set<string>();

  for (const key of PARTS)
    for (const one of batch[key] ?? []) {
      const org = ownerOfUnit.get(one.ident) ?? fallback;
      if (org) add(org, key, one);
      else dropped.add(one.ident);
    }
  for (const upload of batch.uploads ?? []) {
    const id = requestOf(upload);
    const org = (id && ownerOfRequest.get(id)) ?? fallback;
    if (org) add(org, 'uploads', upload);
    else dropped.add(`pull ${id ?? '?'}`);
  }
  if (dropped.size) log.info({ dropped: [...dropped] }, 'batch rows with no organisation');
  return parts;
}
