// Every unit has its own sensors from the moment it exists: the trigger `vehicle_sensors` seeds the
// seven today's screens read, and the migration seeds units that were already there the same way.
import { readdirSync, readFileSync } from 'node:fs';
import { eq, inArray, sql } from 'drizzle-orm';
import { beforeEach, expect, it } from 'vitest';

const { db } = await import('./client.js');
const { organization, sensor, vehicle } = await import('./schema.js');
const { acrossOrgs, withOrg } = await import('./org.js');

const SEVEN = [
  ['speed', 'Speed', 'system', 'position.speed', 'km/h', 'gauge'],
  ['ignition', 'Ignition', 'ignition', 'engine.ignition.status', '', 'key'],
  ['satellites', 'Satellites', 'system', 'position.satellites', '', 'signal'],
  ['signal', 'Signal', 'custom', 'gsm.signal.level', '', 'signal'],
  ['altitude', 'Altitude', 'system', 'position.altitude', 'm', 'dot'],
  ['heading', 'Heading', 'system', 'position.direction', '°', 'dot'],
  ['odometer', 'Odometer', 'mileage', 'vehicle.mileage', 'km', 'milestone'],
];
const of = async (id: string) =>
  (await db.select().from(sensor).where(eq(sensor.vehicleId, id)).orderBy(sensor.position)).map(
    (r) => [r.id, r.name, r.type, r.formula, r.unit, r.icon],
  );

// Each test starts from no unit `s-1` and no unit `o-1`, the latter in another organisation.
beforeEach(() =>
  acrossOrgs(async () => {
    await db.insert(organization).values({ id: 'other', name: 'Other' }).onConflictDoNothing();
    await db.delete(vehicle).where(inArray(vehicle.id, ['s-1', 'o-1']));
  }),
);

it("gives a new unit the seven sensors today's screens read", async () => {
  await db.insert(vehicle).values({ id: 's-1', ident: 's-1', name: 'S' });
  expect(await of('s-1')).toEqual(SEVEN);
  const ign = (await db.select().from(sensor)).find(
    (r) => r.vehicleId === 's-1' && r.id === 'ignition',
  );
  expect(ign?.digital).toEqual({
    on: { word: 'On', tone: 'neutral' },
    off: { word: 'Off', tone: 'neutral' },
  });
  expect(ign?.channel).toBeNull();
});

it('seeds existing units of every organisation from the migration, and a second run adds nothing', async () => {
  await db.insert(vehicle).values({ id: 's-1', ident: 's-1', name: 'S' });
  await withOrg('other', () => db.insert(vehicle).values({ id: 'o-1', ident: 'o-1', name: 'O' }));
  await acrossOrgs(() => db.delete(sensor).where(inArray(sensor.vehicleId, ['s-1', 'o-1'])));
  expect(await acrossOrgs(() => of('o-1'))).toEqual([]);
  const file = readdirSync(new URL('../../drizzle/', import.meta.url)).find((f) =>
    f.endsWith('_sensors.sql'),
  );
  const all = readFileSync(new URL(`../../drizzle/${file}`, import.meta.url), 'utf8').split(
    '--> statement-breakpoint',
  );
  // Without the closing RESET ROLE: inside a transaction it outlives the commit and would leave
  // this one-connection database on its login role, which reads every organisation's rows anyway.
  const seed = all
    .slice(all.findIndex((s) => s.includes('SET LOCAL ROLE fs_system')))
    .filter((s) => !s.includes('RESET ROLE'));
  for (let run = 0; run < 2; run += 1) {
    await db.transaction(async (tx) => {
      for (const s of seed) await tx.execute(sql.raw(s));
    });
    expect(await of('s-1')).toEqual(SEVEN);
    expect(await acrossOrgs(() => of('o-1'))).toEqual(SEVEN);
  }
});

it("takes a unit's sensors along when it goes, and seeds them again when the unit returns", async () => {
  await db.insert(vehicle).values({ id: 's-1', ident: 's-1', name: 'S' });
  await db.delete(vehicle).where(eq(vehicle.id, 's-1'));
  expect(await of('s-1')).toEqual([]);
  await db.insert(vehicle).values({ id: 's-1', ident: 's-1', name: 'S' });
  expect(await of('s-1')).toEqual(SEVEN);
});
