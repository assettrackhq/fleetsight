// An import that waits for its turn while its organisation is deleted.
import { eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';

const { identLane, serially, waitingKeys } = await import('../../adapters/engine/index.js');
const { db } = await import('../../db/client.js');
const { ORG, unitGroup, vehicle } = await import('../../db/schema.js');
const { defaultInstallName, restoreOrganization, softDeleteOrganization } = await import(
  '../settings/index.js'
);
const { importUnits } = await import('./index.js');

const IDENT = 'import-deleted-org';
const GROUP = 'Made after deletion';

it('stores no group of an import whose organisation is deleted while it waits', async () => {
  let release = () => {};
  const held = serially(identLane(IDENT), () => new Promise<void>((done) => (release = done)));
  let importing: ReturnType<typeof importUnits> | undefined;
  try {
    importing = importUnits([{ ident: IDENT, group: GROUP }], false);
    await vi.waitFor(() => expect(waitingKeys()).toContain(identLane(IDENT)));

    expect(await softDeleteOrganization(defaultInstallName)).toEqual({ ok: true });
    release();
    await held;
    expect((await importing).writes).toEqual([]);
    expect(await db.select().from(unitGroup).where(eq(unitGroup.name, GROUP))).toEqual([]);
    expect(await db.select().from(vehicle).where(eq(vehicle.ident, IDENT))).toEqual([]);
  } finally {
    release();
    await held;
    await importing;
    await restoreOrganization(ORG);
  }
});
