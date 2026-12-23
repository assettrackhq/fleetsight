import { sql } from 'drizzle-orm';
import { expect, it } from 'vitest';

const { db } = await import('../../db/client.js');
const { acrossOrgs, asOwner, withOrg } = await import('../../db/org.js');
const { organization, unitGroup, vehicle } = await import('../../db/schema.js');
const { addUnit, createUnitGroup, importUnits, listUnitGroups, unitsOf, updateUnitGroup } =
  await import('./index.js');

await acrossOrgs(() => db.insert(organization).values({ id: 'beta', name: 'Beta' }));
await withOrg('beta', () =>
  db.insert(vehicle).values({ id: 'v-beta', ident: 'cam-beta', name: 'Beta unit' }),
);
await asOwner(() =>
  db.execute(
    sql`create unique index if not exists unit_group_name on unit_group (org_id, lower(name))`,
  ),
);

const unit = (ident: string) => ({ name: ident, ident, plate: '', model: '' });

it('refuses an ident that another organisation holds, which this one cannot see', async () => {
  expect(await addUnit(unit('cam-beta'))).toBeNull();
  expect(await addUnit(unit('cam-mine'))).toMatchObject({ ident: 'cam-mine' });
});

it('reports the import row whose ident another organisation holds, and adds the rest', async () => {
  const { answer } = await importUnits([{ ident: 'cam-beta' }, { ident: 'cam-fresh' }], false);
  expect(answer.lines.map((l) => [l.ident, l.outcome])).toEqual([
    ['cam-beta', 'error'],
    ['cam-fresh', 'add'],
  ]);
  expect(answer.lines[0]?.error).toMatch(/already has this ident/);
});

it('keeps one group per name and no half-made group when the name is taken', async () => {
  expect(await createUnitGroup({ name: 'North' })).toMatchObject({ name: 'North' });
  expect(await createUnitGroup({ name: 'north' })).toEqual({
    error: 'there is already a group called north',
  });
  expect((await listUnitGroups()).filter((g) => g.name.toLowerCase() === 'north')).toHaveLength(1);
});

it('refuses a rename onto a taken name, whatever its case', async () => {
  const south = await createUnitGroup({ name: 'South' });
  if ('error' in south) throw new Error(south.error);
  await db.insert(unitGroup).values({ id: 'raced', name: 'East' });
  expect(await updateUnitGroup(south.id, { name: 'EAST' })).toEqual({
    error: 'there is already a group called EAST',
  });
});

it('never answers a state entered in the future, which a receiver clock running ahead can stamp', async () => {
  const { listUnits } = await import('./index.js');
  const { telemetry } = await import('../../db/schema.js');
  const ahead = new Date(Date.now() + 2 * 60_000);
  await db.insert(vehicle).values({
    id: 'v-ahead',
    ident: 'cam-ahead',
    name: 'Ahead',
    connected: true,
    lastSeenAt: ahead,
  });
  await db
    .insert(telemetry)
    .values({ ident: 'cam-ahead', at: ahead, acc: true, speedKmh: 40, valid: true });
  const [unit] = await listUnits('UTC', ['v-ahead']);
  expect(unit).toMatchObject({ status: 'idle', stateMs: 0 });
});

it('reads a unit list whole, however long, trimmed and without repeats', () => {
  const many = Array.from({ length: 600 }, (_, i) => `u-${i}`);
  expect(unitsOf([...many, ' u-0 ', ''].join(','))).toEqual(many);
  expect(unitsOf(undefined)).toEqual([]);
});
