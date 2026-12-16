// Whether this organisation's units are added by its provider. The provider writes the setting
// straight to the database (enterprise does, for a client its integrator has not let add units); a
// settings write cannot reach it, so the owner it locks out cannot lift it.
import { UNITS_LOCKED } from '@fleetsight/contract';
import { and, eq } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { currentOrg } from '../../db/org.js';
import { setting } from '../../db/schema.js';

export async function unitsLocked(): Promise<boolean> {
  const [row] = await db
    .select({ value: setting.value })
    .from(setting)
    .where(and(eq(setting.orgId, currentOrg()), eq(setting.key, 'unitsLocked')));
  return row?.value === true;
}

export const LOCKED = { error: 'units are added by your provider', code: UNITS_LOCKED } as const;

/// A patch that would put another device on the unit: a new ID, or another protocol.
export const changesDevice = (patch: { ident?: unknown; protocol?: unknown }): boolean =>
  patch.ident !== undefined || patch.protocol !== undefined;
