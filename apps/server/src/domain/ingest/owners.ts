// One gateway serves every organisation of the install, so a batch can speak of units of several:
// the queue takes it as one row per organisation, each applied as that one's.

import type { IngestBatch } from '@routly/contract';
import { and, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { acrossOrgs } from '../../db/org.js';
import { organization, sdRequest, telemetry, vehicle } from '../../db/schema.js';
import { log } from '../../infra/log.js';
import { deps, media as storage } from '../../ports/index.js';
import { noteUnclaimed } from '../fleet/index.js';

const PARTS = ['positions', 'events', 'media', 'health', 'usage', 'log'] as const;

export class DeletedOrganization extends Error {}

export function unitsOf(batch: IngestBatch): string[] {
  const units = new Set<string>();
  for (const part of PARTS) for (const one of batch[part] ?? []) units.add(one.ident);
  return [...units];
}

/** A cross-tenant lookup: a signed gateway batch has no caller organization of its own. */
export async function liveOrganizations(orgIds: string[]): Promise<Set<string>> {
  if (orgIds.length === 0) return new Set();
  return acrossOrgs(async () => {
    const rows = await db
      .select({ id: organization.id })
      .from(organization)
      .where(and(inArray(organization.id, orgIds), isNull(organization.deletedAt)));
    return new Set(rows.map((row) => row.id));
  });
}

const timeOf = (row: object): number | undefined => {
  const at =
    (row as { timestamp?: unknown; at?: unknown }).timestamp ?? (row as { at?: unknown }).at;
  const ms = typeof at === 'string' ? Date.parse(at) : Number.NaN;
  return Number.isFinite(ms) ? ms : undefined;
};

const dropFile = (key: string) =>
  void storage()
    .remove(key)
    .catch((err: unknown) => log.warn({ err, key }, "a dropped clip's file was not removed"));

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
export async function splitByOrg(batch: IngestBatch): Promise<Map<string, IngestBatch>> {
  const idents = unitsOf(batch);
  const requests = (batch.uploads ?? []).map(requestOf).filter((id) => id !== undefined);
  const ownerOfUnit = new Map<string, string>();
  const ownerOfRequest = new Map<string, string>();
  const removedFromDeleted = new Set<string>();
  if (idents.length) {
    for (const row of await acrossOrgs(() =>
      db
        .select({ ident: vehicle.ident, org: vehicle.orgId })
        .from(vehicle)
        .innerJoin(organization, eq(organization.id, vehicle.orgId))
        .where(and(inArray(vehicle.ident, idents), isNull(organization.deletedAt))),
    ))
      ownerOfUnit.set(row.ident, row.org);
    /// A removed unit leaves its identifier in telemetry. It must never turn unknown on deletion
    /// and make the gateway and its storage work across two different organizations.
    for (const row of await acrossOrgs(() =>
      db
        .select({ ident: telemetry.ident })
        .from(telemetry)
        .innerJoin(organization, eq(organization.id, telemetry.orgId))
        .where(and(inArray(telemetry.ident, idents), isNotNull(organization.deletedAt)))
        .groupBy(telemetry.ident),
    ))
      removedFromDeleted.add(row.ident);
  }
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
      const org =
        ownerOfUnit.get(one.ident) ?? (removedFromDeleted.has(one.ident) ? undefined : fallback);
      if (org) add(org, key, one);
      else {
        dropped.add(one.ident);
        noteUnclaimed(one.ident, timeOf(one) ?? Date.parse(batch.sentAt));
        /// No row will point at the clip's file, so nothing else would ever remove it.
        if (key === 'media') dropFile((one as { storageKey: string }).storageKey);
      }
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
