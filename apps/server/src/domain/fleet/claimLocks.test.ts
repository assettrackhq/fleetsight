// What adding a unit holds while its transaction is open. Only a database with several connections
// can show it: set FS_TEST_DATABASE_URL to a disposable Postgres to run these.
import { sql } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';

const { db, rowsOf } = await import('../../db/client.js');
const { asOwner } = await import('../../db/org.js');
const { unitGroup } = await import('../../db/schema.js');
const { deps } = await import('../../ports/index.js');
const { softDeleteOrganization } = await import('../settings/index.js');
const { importUnits, removeUnit } = await import('./index.js');
const { claimIdent } = await import('./vehicles.js');

const pooled = it.skipIf(deps().database.singleConnection);

/// A claim whose transaction stays open until `release`.
async function openClaim(ident: string) {
  let release = () => {};
  const parked = new Promise<void>((done) => (release = done));
  let claimed: (id: string) => void = () => {};
  const id = new Promise<string>((done) => (claimed = done));
  const done = db.transaction(async (tx) => {
    const unit = await claimIdent(tx, { ident, name: ident, plate: '', model: '' });
    claimed(unit?.id ?? '');
    await parked;
  });
  return { id: await id, release: () => release(), done };
}

pooled(
  'imports side by side, each with a new unit in a new group, all succeed',
  async () => {
    const failures: string[] = [];
    for (let round = 0; round < 8; round += 1) {
      const done = await Promise.allSettled(
        ['a', 'b'].map((side) =>
          importUnits([{ ident: `pair-${side}${round}`, group: `Group ${side}${round}` }], false),
        ),
      );
      for (const one of done)
        if (one.status === 'rejected') failures.push(String(one.reason?.cause ?? one.reason));
    }
    expect(failures).toEqual([]);
  },
  20_000,
);

pooled('an insert does not wait for a claim that has not committed', async () => {
  const claim = await openClaim('claim-open');
  let committed = false;
  const ending = claim.done.then(() => (committed = true));
  const timer = setTimeout(claim.release, 2_000);
  try {
    await db.insert(unitGroup).values({ id: 'beside-claim', name: 'Beside a claim' });
    expect(committed).toBe(false);
  } finally {
    clearTimeout(timer);
    claim.release();
    await ending;
  }
});

pooled('a deletion waits for an open claim and counts its unit', async () => {
  for (const { id } of await rowsOf<{ id: string }>(sql`select id from vehicle`))
    await removeUnit(id);
  const claim = await openClaim('claim-counted');
  const deleting = softDeleteOrganization('any name');
  try {
    await vi.waitFor(async () => {
      const waiting = await asOwner(() =>
        rowsOf<{ count: number }>(sql`
          select count(*)::int as count from pg_stat_activity
          where wait_event_type = 'Lock' and query like 'select%from "organization"%for update'
            and datname = current_database()`),
      );
      expect(waiting[0]?.count).toBe(1);
    });
  } finally {
    claim.release();
    await claim.done;
  }
  expect(await deleting).toMatchObject({ units: 1 });
});
