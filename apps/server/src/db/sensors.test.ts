// Every unit has its own sensors from the moment it exists: the trigger `vehicle_sensors` seeds its
// protocol's defaults, and the migration seeds units that were already there the same way.
import { readdirSync, readFileSync } from 'node:fs';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { beforeEach, expect, it } from 'vitest';

const { db } = await import('./client.js');
const { organization, sensor, vehicle } = await import('./schema.js');
const { acrossOrgs, withOrg } = await import('./org.js');

const GPS = [
  ['speed', 'Speed', 'system', 'position.speed', 'km/h', 'gauge'],
  ['satellites', 'Satellites', 'system', 'position.satellites', '', 'signal'],
  ['altitude', 'Altitude', 'system', 'position.altitude', 'm', 'dot'],
  ['heading', 'Heading', 'system', 'position.direction', '°', 'dot'],
];
const ignition = (formula: string) => ['ignition', 'Ignition', 'ignition', formula, '', 'key'];
const signal = (formula: string) => ['signal', 'Signal', 'custom', formula, '', 'signal'];
const odometer = (formula: string) => [
  'odometer',
  'Odometer',
  'mileage',
  formula,
  'km',
  'milestone',
];
const [speed, satellites, altitude, heading] = GPS;
const TELTONIKA = [
  speed,
  ignition('teltonika.239 != 0'),
  satellites,
  signal('teltonika.21'),
  altitude,
  heading,
  odometer('teltonika.16 * 0.001'),
  ['power', 'Power', 'custom', 'teltonika.66 * 0.001', 'V', 'plug'],
  ['trip', 'Trip', 'customDigital', 'teltonika.250 != 0', '', 'timer'],
];
const JT808 = [
  speed,
  ignition('bit(jt808.status, 1)'),
  satellites,
  signal('jt808.0xe8_0x2003_4 ?? jt808.0x30'),
  altitude,
  heading,
  odometer('jt808.0x01 / 10'),
];
const ALARM = (id: string, name: string, formula: string) => [
  id,
  name,
  'customDigital',
  formula,
  '',
  'power',
];
const N9M = [
  speed,
  ignition('engine.ignition.status'),
  satellites,
  signal('gsm.signal.level'),
  altitude,
  heading,
  ['power', 'Power', 'custom', 'external.powersource.voltage / 100', 'V', 'plug'],
  ALARM('gnssFailure', 'GPS failure', 'gnss.failure.alarm'),
  ALARM('shutdown', 'Power off', 'if(shutdown.alarm, 1, shutdown.alarm)'),
  ALARM('videoLoss', 'Video loss', 'video.loss.alarm'),
  ALARM('videoBlind', 'Camera covered', 'video.blind.alarm'),
  ALARM('lowVoltage', 'Low voltage', 'low.voltage.alarm'),
  ALARM('emergency', 'Emergency', 'emergency.alarm'),
  ['storage', 'Storage', 'storage', 'storage.media.malfunction', '', 'hardDrive'],
  [
    'card1Free',
    'Card 1 free space',
    'custom',
    'storage.media.free.size.1 / storage.media.total.size.1 * 100',
    '%',
    'hardDrive',
  ],
  [
    'card2Free',
    'Card 2 free space',
    'custom',
    'storage.media.free.size.2 / storage.media.total.size.2 * 100',
    '%',
    'hardDrive',
  ],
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

it('gives a new unit of no protocol the GPS sensors, and one of a protocol its defaults', async () => {
  await db.insert(vehicle).values({ id: 's-1', ident: 's-1', name: 'S' });
  expect(await of('s-1')).toEqual(GPS);
  await db.delete(vehicle).where(eq(vehicle.id, 's-1'));
  await db
    .insert(vehicle)
    .values({ id: 's-1', ident: 's-1', name: 'S', expectedProtocol: 'jt808' });
  expect(await of('s-1')).toEqual(JT808);
  await db.delete(vehicle).where(eq(vehicle.id, 's-1'));
  await db.insert(vehicle).values({ id: 's-1', ident: 's-1', name: 'S', protocol: 'teltonika' });
  expect(await of('s-1')).toEqual(TELTONIKA);
  await db.delete(vehicle).where(eq(vehicle.id, 's-1'));
  await db.insert(vehicle).values({ id: 's-1', ident: 's-1', name: 'S', expectedProtocol: 'n9m' });
  expect(await of('s-1')).toEqual(N9M);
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
    expect(await of('s-1')).toEqual(GPS);
    expect(await acrossOrgs(() => of('o-1'))).toEqual(GPS);
  }
});

it("takes a unit's sensors along when it goes, and seeds them again when the unit returns", async () => {
  await db.insert(vehicle).values({ id: 's-1', ident: 's-1', name: 'S' });
  await db.delete(vehicle).where(eq(vehicle.id, 's-1'));
  expect(await of('s-1')).toEqual([]);
  await db.insert(vehicle).values({ id: 's-1', ident: 's-1', name: 'S' });
  expect(await of('s-1')).toEqual(GPS);
});

it("gives a unit its protocol's defaults when first heard, unless its sensors were changed", async () => {
  const learn = (protocol: string) =>
    db.execute(
      sql`SELECT app.learn_sensors(org_id, id, ${protocol}) FROM vehicle WHERE id = 's-1'`,
    );
  await db.insert(vehicle).values({ id: 's-1', ident: 's-1', name: 'S' });
  await learn('teltonika');
  expect(await of('s-1')).toEqual(TELTONIKA);

  // The seven seeded before parameters were raw count as untouched too.
  await db.delete(sensor).where(eq(sensor.vehicleId, 's-1'));
  await db.execute(sql`INSERT INTO sensor (org_id, vehicle_id, id, position, name, type, formula, unit, icon, digital)
    SELECT v.org_id, v.id, d.id, d.position, d.name, d.type, d.formula, d.unit, d.icon, d.digital
    FROM vehicle v, (SELECT * FROM app.default_sensors(NULL) UNION ALL VALUES
      ('ignition', 1, 'Ignition', 'ignition', 'engine.ignition.status', '', 'key',
        '{"on":{"word":"On","tone":"neutral"},"off":{"word":"Off","tone":"neutral"}}'::jsonb),
      ('signal', 3, 'Signal', 'custom', 'gsm.signal.level', '', 'signal', NULL),
      ('odometer', 6, 'Odometer', 'mileage', 'vehicle.mileage', 'km', 'milestone', NULL)) d
    WHERE v.id = 's-1'`);
  await learn('jt808');
  /// A history no migration renamed still holds the old names.
  expect(await of('s-1')).toEqual([
    speed,
    ignition('(bit(jt808.status, 1)) ?? engine.ignition.status'),
    satellites,
    signal('(jt808.0xe8_0x2003_4 ?? jt808.0x30) ?? gsm.signal.level'),
    altitude,
    heading,
    odometer('(jt808.0x01 / 10) ?? vehicle.mileage'),
  ]);

  // A protocol set wrongly and corrected: one protocol's defaults become another's.
  await db.delete(sensor).where(eq(sensor.vehicleId, 's-1'));
  await db.execute(sql`SELECT app.seed_sensors(org_id, id) FROM vehicle WHERE id = 's-1'`);
  await learn('teltonika');
  await learn('jt808');
  expect(await of('s-1')).toEqual(JT808);

  await db
    .update(sensor)
    .set({ name: 'Speed now' })
    .where(and(eq(sensor.vehicleId, 's-1'), eq(sensor.id, 'speed')));
  await learn('teltonika');
  expect((await of('s-1')).map((r) => r[3])).toEqual(JT808.map((r) => r?.[3]));

  await db.delete(sensor).where(eq(sensor.vehicleId, 's-1'));
  await db.execute(sql`SELECT app.seed_sensors(org_id, id) FROM vehicle WHERE id = 's-1'`);
  await learn('n9m');
  expect(await of('s-1')).toEqual(N9M);
});

it('leaves the sensors of a unit that follows a template', async () => {
  await db.insert(vehicle).values({ id: 's-1', ident: 's-1', name: 'S' });
  await db.update(vehicle).set({ sensorTemplateId: 'fmb920' }).where(eq(vehicle.id, 's-1'));
  await db.execute(
    sql`SELECT app.learn_sensors(org_id, id, 'teltonika') FROM vehicle WHERE id = 's-1'`,
  );
  expect(await of('s-1')).toEqual(GPS);
});

it('counts the old and new N9M seeded sets as untouched', async () => {
  const learn = (protocol: string) =>
    db.execute(
      sql`SELECT app.learn_sensors(org_id, id, ${protocol}) AS changed FROM vehicle WHERE id = 's-1'`,
    );
  await db.insert(vehicle).values({ id: 's-1', ident: 's-1', name: 'S' });
  await db.delete(sensor).where(eq(sensor.vehicleId, 's-1'));
  await db.execute(sql`INSERT INTO sensor (org_id, vehicle_id, id, position, name, type, formula, unit, icon, digital)
    SELECT v.org_id, v.id, d.id, d.position, d.name, d.type, d.formula, d.unit, d.icon, d.digital
    FROM vehicle v, app.default_sensors('n9m') d
    WHERE v.id = 's-1' AND d.id NOT IN (
      'gnssFailure', 'shutdown', 'videoLoss', 'videoBlind', 'lowVoltage', 'emergency',
      'storage', 'card1Free', 'card2Free')`);
  const old = await of('s-1');
  expect(old).toEqual(N9M.slice(0, 7));
  const learnedOld = (await learn('n9m')) as unknown as { rows: { changed: boolean }[] };
  expect(learnedOld.rows[0]?.changed).toBe(true);
  expect(await of('s-1')).toEqual(N9M);
  const learnedNew = (await learn('n9m')) as unknown as { rows: { changed: boolean }[] };
  expect(learnedNew.rows[0]?.changed).toBe(false);
  expect(await of('s-1')).toEqual(N9M);
});

it('reads N9M alarm words and card health from the console vocabulary', async () => {
  await db.insert(vehicle).values({ id: 's-1', ident: 's-1', name: 'S', protocol: 'n9m' });
  const rows = await db.select().from(sensor).where(eq(sensor.vehicleId, 's-1'));
  const byId = new Map(rows.map((r) => [r.id, r]));
  expect(byId.get('gnssFailure')?.digital).toEqual({
    on: { word: 'Active', tone: 'red' },
    off: { word: 'Off', tone: 'neutral' },
  });
  expect(byId.get('shutdown')?.digital).toEqual({
    on: { word: 'Active', tone: 'red' },
    off: { word: 'Off', tone: 'neutral' },
  });
  expect(byId.get('storage')?.digital).toEqual({
    on: { word: 'Fault', tone: 'red' },
    off: { word: 'OK', tone: 'neutral' },
  });
  expect(byId.get('card1Free')?.unit).toBe('%');
});
