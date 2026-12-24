// The organisations an install holds, for work nobody asked for on any one's behalf.
import { asc, isNull } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { acrossOrgs, withOrg } from '../../db/org.js';
import { organization } from '../../db/schema.js';

/**
 * Runs `work` once for every organisation, one after another, each in its own. One that fails does
 * not stop the rest; the first failure is thrown once all have run, so the job still reports it.
 * `live` leaves out the deleted ones, for work that reaches people or services outside the install.
 */
export async function eachOrg(
  work: () => Promise<unknown>,
  which: 'all' | 'live' = 'all',
): Promise<void> {
  const all = await acrossOrgs(() =>
    db
      .select({ id: organization.id })
      .from(organization)
      .where(which === 'live' ? isNull(organization.deletedAt) : undefined)
      .orderBy(asc(organization.id)),
  );
  const failed: unknown[] = [];
  for (const { id } of all) await withOrg(id, work).catch((error: unknown) => failed.push(error));
  if (failed.length) throw failed[0];
}
