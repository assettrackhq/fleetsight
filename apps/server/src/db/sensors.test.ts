// Every unit has its own sensors from the moment it exists: the trigger `vehicle_sensors` seeds the
// seven today's screens read, and the migration seeds units that were already there the same way.
import { readdirSync, readFileSync } from 'node:fs';
import { eq, sql } from 'drizzle-orm';
import { expect, it } from 'vitest';

const { db } = await import('./client.js');
const { sensor, vehicle } = await import('./schema.js');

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

it('seeds an existing unit from the migration, and a second run adds nothing', async () => {
  await db.delete(sensor).where(eq(sensor.vehicleId, 's-1'));
  const file = readdirSync(new URL('../../drizzle/', import.meta.url)).find((f) =>
    f.endsWith('_sensors.sql'),
  );
  const all = readFileSync(new URL(`../../drizzle/${file}`, import.meta.url), 'utf8').split(
    '--> statement-breakpoint',
  );
  const seed = all.slice(all.findIndex((s) => s.includes('SET LOCAL ROLE fs_system')));
  for (let run = 0; run < 2; run += 1)
    await db.transaction(async (tx) => {
      for (const s of seed) await tx.execute(sql.raw(s));
    });
  expect(await of('s-1')).toEqual(SEVEN);
});

it("takes a unit's sensors along when it goes, and seeds them again when the unit returns", async () => {
  await db.delete(vehicle).where(eq(vehicle.id, 's-1'));
  expect(await of('s-1')).toEqual([]);
  await db.insert(vehicle).values({ id: 's-1', ident: 's-1', name: 'S' });
  expect(await of('s-1')).toEqual(SEVEN);
});
