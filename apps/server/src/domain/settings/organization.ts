// An organization is never purged from the console: the marker closes access while its data
// stays in place, and only an install operator can clear it again.
// The unit refusal precedes name checking so a changed fleet cannot make its count misleading.
import { and, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import { db, type Tx } from '../../db/client.js';
import { acrossOrgs, currentOrg } from '../../db/org.js';
import { organization, setting, vehicle } from '../../db/schema.js';
import { defaultInstallName } from './settings.js';

export const ORGANIZATION_NAME = 'Type the organization name exactly as it is shown';

export async function organizationIsLive(): Promise<boolean> {
  const row = (
    await db
      .select({ deletedAt: organization.deletedAt })
      .from(organization)
      .where(eq(organization.id, currentOrg()))
  )[0];
  return row?.deletedAt == null;
}

export async function unitsLeft(): Promise<number> {
  const row = (await db.select({ units: sql<number>`count(*)::int` }).from(vehicle))[0];
  return row?.units ?? 0;
}

/**
 * Whether the organization is live, held so until the transaction ends. Claims take `key share`, the
 * lock every insert with an org_id takes on this row through its foreign key, so they stand beside
 * inserts and each other; deletion takes `update`, which excludes them all. A unit therefore cannot
 * accompany a deleted organization.
 */
export async function lockLiveOrganization(
  tx: Tx,
  strength: 'key share' | 'update',
): Promise<boolean> {
  const id = currentOrg();
  const [live] = await acrossOrgs(() =>
    tx
      .select({ id: organization.id })
      .from(organization)
      .where(and(eq(organization.id, id), isNull(organization.deletedAt)))
      .for(strength),
  );
  return live !== undefined;
}

/** The organization row is install-owned; only its caller-scoped marker changes here. */
export async function softDeleteOrganization(
  askedName: unknown,
): Promise<{ ok: true } | { error: string; units?: number }> {
  return await db.transaction(async (tx) => {
    if (!(await lockLiveOrganization(tx, 'update')))
      return { error: 'organization is already deleted' };
    const units = (await tx.select({ units: sql<number>`count(*)::int` }).from(vehicle))[0]?.units;
    if (units)
      return {
        error: `Delete the ${units} remaining ${units === 1 ? 'unit' : 'units'} first`,
        units,
      };
    const [name] = await tx
      .select({ value: setting.value })
      .from(setting)
      .where(eq(setting.key, 'installName'))
      .for('update');
    if (askedName !== String(name?.value ?? defaultInstallName))
      return { error: ORGANIZATION_NAME };
    await acrossOrgs(() =>
      tx
        .update(organization)
        .set({ deletedAt: new Date() })
        .where(eq(organization.id, currentOrg())),
    );
    return { ok: true };
  });
}

export async function restoreOrganization(id: string): Promise<{ name: string } | null> {
  const restored = (
    await acrossOrgs(() =>
      db
        .update(organization)
        .set({ deletedAt: null })
        .where(and(eq(organization.id, id), isNotNull(organization.deletedAt)))
        .returning({ name: organization.name }),
    )
  )[0];
  return restored ? { name: restored.name } : null;
}
