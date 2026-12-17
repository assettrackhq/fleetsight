// Migration 0041 moves stored parameters from the names intake gave them to the raw keys the device
// sends, back on the raw scale, and rewrites the formulas that read them: every sensor reads over the
// stored history what it read before, with no recompute.
import { readdirSync, readFileSync } from 'node:fs';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { expect, it } from 'vitest';

const { db } = await import('./client.js');
const { paramKeys, sensor, sensorChange, sensorTemplate, sensorTemplateEntry, telemetry, vehicle } =
  await import('./schema.js');
const { digestOf } = await import('../domain/ingest/keySets.js');
const { latestReadings } = await import('../domain/ingest/index.js');
const { noteProtocols } = await import('../domain/fleet/index.js');

const AT = new Date('2026-05-04T08:00:00.000Z');
const EARLIER = new Date('2026-05-04T07:00:00.000Z');
const LATER = new Date('2026-05-04T09:00:00.000Z');
const ON = { on: { word: 'On', tone: 'neutral' }, off: { word: 'Off', tone: 'neutral' } } as const;

/// A unit as it stood before: the seven seeded sensors, one more over a renamed key, one message.
async function before(
  id: string,
  protocol: 'teltonika' | 'jt808' | null,
  extra: { name: string; formula: string },
  changes: Record<string, number | boolean>,
) {
  await db.insert(vehicle).values({ id, ident: id, name: id, protocol });
  await db.delete(sensor).where(eq(sensor.vehicleId, id));
  const own = (row: Omit<typeof sensor.$inferInsert, 'vehicleId' | 'orgId'>) => ({
    ...row,
    vehicleId: id,
  });
  await db.insert(sensor).values([
    own({
      id: 'speed',
      position: 0,
      name: 'Speed',
      type: 'system',
      formula: 'position.speed',
      unit: 'km/h',
      icon: 'gauge',
    }),
    own({
      id: 'ignition',
      position: 1,
      name: 'Ignition',
      type: 'ignition',
      formula: 'engine.ignition.status',
      icon: 'key',
      digital: ON,
    }),
    own({
      id: 'signal',
      position: 3,
      name: 'Signal',
      type: 'custom',
      formula: 'gsm.signal.level',
      icon: 'signal',
    }),
    own({
      id: 'odometer',
      position: 6,
      name: 'Odometer',
      type: 'mileage',
      formula: 'vehicle.mileage',
      unit: 'km',
      icon: 'milestone',
    }),
    own({ id: 'extra', position: 7, ...extra, type: 'custom', icon: 'dot' }),
  ]);
  const keys = [
    ...new Set([
      'engine.ignition.status',
      'gsm.signal.level',
      'position.valid',
      'vehicle.mileage',
      ...Object.keys(changes),
    ]),
  ];
  const [set] = await db
    .insert(paramKeys)
    .values({ ident: id, digest: digestOf(keys), keys: [...keys].sort() })
    .returning({ id: paramKeys.id });
  await db.insert(telemetry).values({
    ...{ ident: id, at: AT, lat: 59, lon: 18, speedKmh: 40, valid: true },
    ...{ acc: true, odometerKm: 1234.5, rssi: 21, keysId: set?.id },
  });
  await db
    .insert(sensorChange)
    .values(Object.entries(changes).map(([key, value]) => ({ ident: id, key, at: AT, value })));
}

/// A message the gateway sends now, under the raw keys.
async function raw(id: string, changes: Record<string, number>) {
  const keys = ['position.valid', ...Object.keys(changes)].sort();
  const [set] = await db
    .insert(paramKeys)
    .values({ ident: id, digest: digestOf(keys), keys })
    .returning({ id: paramKeys.id });
  await db
    .insert(telemetry)
    .values({ ident: id, at: LATER, lat: 59, lon: 18, valid: true, keysId: set?.id });
  await db
    .insert(sensorChange)
    .values(Object.entries(changes).map(([key, value]) => ({ ident: id, key, at: LATER, value })));
}

const custom = (vehicleId: string, sensors: Record<string, string>) =>
  db.insert(sensor).values(
    Object.entries(sensors).map(([id, formula], n) => ({
      ...{ vehicleId, id, position: 10 + n, name: id, type: 'custom' as const },
      ...{ formula, icon: 'dot' as const },
    })),
  );

const readings = async (id: string) =>
  Object.fromEntries(((await latestReadings(id)) ?? []).map((s) => [s.key, s.value]));

const migrate = async () => {
  const file = readdirSync(new URL('../../drizzle/', import.meta.url)).find((f) =>
    f.endsWith('_raw_params.sql'),
  );
  const all = readFileSync(new URL(`../../drizzle/${file}`, import.meta.url), 'utf8').split(
    '--> statement-breakpoint',
  );
  // Without the closing RESET ROLE, as in db/sensors.test.ts.
  const data = all
    .slice(all.findIndex((s) => s.includes('SET LOCAL ROLE fs_system')))
    .filter((s) => !s.includes('RESET ROLE'));
  await db.transaction(async (tx) => {
    for (const s of data) await tx.execute(sql.raw(s));
  });
};

it('renames and rescales stored parameters, merges key sets, and every sensor reads the same', async () => {
  /// The values as the gateway computed them, in floating point.
  await before(
    'rp-t',
    'teltonika',
    { name: 'Temp', formula: 'sensor.temperature.1 + external.powersource.voltage' },
    {
      'engine.ignition.status': true,
      'external.powersource.voltage': 12345 * 0.001,
      'sensor.temperature.1': -15 * 0.1,
      'trip.status': true,
    },
  );
  await before(
    'rp-j',
    'jt808',
    { name: 'Fuel', formula: 'fuel.volume' },
    {
      'status.bitmask': 3,
      'fuel.volume': 505 / 10,
      'ain.0': 7,
    },
  );
  /// A set already under the raw keys, which the renamed one becomes.
  const dup = [
    'gsm.signal.level',
    'position.valid',
    'teltonika.239',
    'teltonika.66',
    'teltonika.72',
    'trip.status',
    'vehicle.mileage',
  ];
  const [twin] = await db
    .insert(paramKeys)
    .values({ ident: 'rp-t', digest: digestOf(dup), keys: dup })
    .returning({ id: paramKeys.id });
  await db
    .insert(telemetry)
    .values({ ident: 'rp-t', at: EARLIER, lat: 59, lon: 18, keysId: twin?.id });

  const was = { t: await readings('rp-t'), j: await readings('rp-j') };
  expect([was.t.ignition, was.t.odometer, was.t.extra, was.j.ignition, was.j.extra]).toEqual([
    ...['On', '1235 km', '10.8', 'On', '50.5'],
  ]);
  await migrate();
  expect(await readings('rp-t')).toEqual(was.t);
  expect(await readings('rp-j')).toEqual(was.j);

  const changes = (
    await db
      .select()
      .from(sensorChange)
      .where(inArray(sensorChange.ident, ['rp-t', 'rp-j']))
  )
    .map((r) => [r.ident, r.key, r.value])
    .sort((a, b) => `${a[0]}${a[1]}`.localeCompare(`${b[0]}${b[1]}`));
  expect(changes).toEqual([
    ['rp-j', 'ain.0', 7],
    ['rp-j', 'jt808.0x02', 505],
    ['rp-j', 'jt808.status', 3],
    ['rp-t', 'teltonika.239', 1],
    ['rp-t', 'teltonika.66', 12345],
    ['rp-t', 'teltonika.72', 2 ** 32 - 15],
    /// A trip word of 0 to 3 kept as a boolean cannot be taken back.
    ['rp-t', 'trip.status', true],
  ]);

  const sets = await db.select().from(paramKeys).where(eq(paramKeys.ident, 'rp-t'));
  expect(sets).toHaveLength(1);
  expect(sets[0]?.digest).toBe(digestOf(sets[0]?.keys ?? []));
  expect(sets[0]?.keys).toEqual([...dup].sort());
  const rows = await db.select().from(telemetry).where(eq(telemetry.ident, 'rp-t'));
  expect(rows.map((r) => r.keysId)).toEqual([sets[0]?.id, sets[0]?.id]);

  const formulas = Object.fromEntries(
    (await db.select().from(sensor).where(eq(sensor.vehicleId, 'rp-t'))).map((s) => [
      s.id,
      s.formula,
    ]),
  );
  expect(formulas).toMatchObject({
    ignition: '((teltonika.239 != 0) ?? engine.ignition.status)',
    odometer: '((teltonika.16 * 0.001) ?? vehicle.mileage)',
    signal: '(teltonika.21 ?? gsm.signal.level)',
    extra: '(signed(teltonika.72, 32) * 0.1) + (teltonika.66 * 0.001)',
  });
});

it('rewrites the entries of a template an organisation made, and the names it keeps', async () => {
  await db.insert(sensorTemplate).values({ id: 'own', name: 'Own' });
  await db.insert(sensorTemplateEntry).values(
    [
      ['ignition', 'ignition', 'engine.ignition.status'],
      ['power', 'custom', 'external.powersource.voltage'],
      ['trip', 'custom', 'trip.status'],
      ['gnss', 'custom', 'gnss.state.enum'],
    ].map(([id, type, formula], position) => ({
      templateId: 'own',
      id: id as string,
      position,
      name: id as string,
      type: type as 'custom',
      formulas: [formula as string],
      icon: 'dot' as const,
    })),
  );
  await db.insert(vehicle).values({
    id: 'rp-own',
    ident: 'rp-own',
    name: 'own',
    protocol: 'teltonika',
    sensorTemplateId: 'own',
  });
  await db
    .insert(vehicle)
    .values({ id: 'rp-door', ident: 'rp-door', name: 'door', protocol: 'jt808' });
  await db.insert(sensor).values({
    vehicleId: 'rp-door',
    id: 'door',
    position: 9,
    name: 'Door',
    type: 'custom',
    formula: 'door.lock.status',
    icon: 'dot',
  });
  await migrate();
  const entries = Object.fromEntries(
    (
      await db.select().from(sensorTemplateEntry).where(eq(sensorTemplateEntry.templateId, 'own'))
    ).map((e) => [e.id, e.formulas]),
  );
  expect(entries).toEqual({
    ignition: ['((teltonika.239 != 0) ?? engine.ignition.status)'],
    power: ['(teltonika.66 * 0.001)'],
    trip: ['((teltonika.250 != 0) ?? trip.status)'],
    gnss: ['(gnss.state.enum ?? teltonika.69 ?? teltonika.71)'],
  });
  const [door] = await db
    .select()
    .from(sensor)
    .where(and(eq(sensor.vehicleId, 'rp-door'), eq(sensor.id, 'door')));
  expect(door?.formula).toBe('(bit(jt808.status, 13) ?? door.lock.status)');
});

it('reads GNSS state, the derived values and Jimi power the same over old history and raw messages', async () => {
  /// IO 71 means another thing on an FMB, and GNSS state on an FMC6xx, whose IO 69 went out raw.
  await before(
    'rp-fmb',
    'teltonika',
    { name: 'Gnss', formula: 'gnss.state.enum' },
    {
      /// Ignition is kept in sensor_change, as intake kept it.
      'engine.ignition.status': true,
      'gnss.state.enum': 3,
      'teltonika.71': 99,
      'teltonika.253': 3,
      'harsh.cornering.angle': 40,
    },
  );
  await custom('rp-fmb', { corner: 'harsh.cornering.angle' });
  await before(
    'rp-fmc',
    'teltonika',
    { name: 'Gnss', formula: 'gnss.state.enum' },
    {
      /// Ignition is kept in sensor_change, as intake kept it.
      'engine.ignition.status': true,
      'gnss.state.enum': 2,
      'teltonika.69': 7,
    },
  );
  await before(
    'rp-ain',
    'jt808',
    { name: 'Ain0', formula: 'ain.0' },
    {
      'ain.0': 7,
      'ain.1': 2,
      'door.lock.status': true,
    },
  );
  await custom('rp-ain', { ain1: 'ain.1', door: 'door.lock.status' });
  /// Jimi's 0x2003 carries the cell and the supply in hundredths; 0x2005 the supply in tenths.
  await before(
    'rp-jimi',
    'jt808',
    { name: 'Battery', formula: 'battery.voltage' },
    {
      'battery.voltage': 412 / 100,
      'external.powersource.voltage': 2400 / 100,
      'gsm.signal.level': 23,
    },
  );
  await custom('rp-jimi', { power: 'external.powersource.voltage' });
  await before(
    'rp-jimi5',
    'jt808',
    { name: 'Battery', formula: 'battery.voltage' },
    {
      'battery.voltage': 390 / 100,
      'external.powersource.voltage': 120 / 10,
    },
  );
  await custom('rp-jimi5', { power: 'external.powersource.voltage' });
  const units = ['rp-fmb', 'rp-fmc', 'rp-ain', 'rp-jimi', 'rp-jimi5'];
  const was = await Promise.all(units.map(readings));
  expect(was.map((r) => [r.extra, r.corner, r.ain1, r.door, r.power])).toEqual([
    ['3', '40', undefined, undefined, undefined],
    ['2', undefined, undefined, undefined, undefined],
    ['7', undefined, '2', '1', undefined],
    ['4.1', undefined, undefined, undefined, '24'],
    ['3.9', undefined, undefined, undefined, '12'],
  ]);
  await migrate();
  expect(await Promise.all(units.map(readings))).toEqual(was);

  await raw('rp-fmb', {
    'teltonika.239': 1,
    'teltonika.69': 3,
    'teltonika.71': 99,
    'teltonika.253': 3,
    'teltonika.254': 40,
  });
  await raw('rp-fmc', { 'teltonika.239': 1, 'teltonika.71': 2 });
  await raw('rp-ain', { 'jt808.0x2b': 2 * 65536 + 7, 'jt808.status': 1 << 12 });
  await raw('rp-jimi', {
    'jt808.0xe8_0x2003_3': 412,
    'jt808.0xe8_0x2003_4': 23,
    'jt808.0xe8_0x2003_5': 2400,
  });
  await raw('rp-jimi5', { 'jt808.0xe8_0x2005_0x0001': 390, 'jt808.0xe8_0x2005_0x2001': 120 });
  const now = await Promise.all(units.map(readings));
  expect(now.map((r) => [r.extra, r.corner, r.ain1, r.door, r.power])).toEqual(
    was.map((r) => [r.extra, r.corner, r.ain1, r.door, r.power]),
  );
  /// Before, Signal read the telemetry column; a raw message has only Jimi's grade.
  expect(now[3]?.signal).toBe('23');
});

it('renames the history and sensors of a unit whose protocol is first learned after the migration', async () => {
  await before(
    'rp-late',
    null,
    { name: 'Fuel', formula: 'fuel.volume' },
    {
      'status.bitmask': 3,
      'fuel.volume': 505 / 10,
    },
  );
  const was = await readings('rp-late');
  await migrate();
  const keys = async () =>
    (await db.select().from(sensorChange).where(eq(sensorChange.ident, 'rp-late')))
      .map((r) => [r.key, r.value])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  expect(await keys()).toEqual([
    ['fuel.volume', 50.5],
    ['status.bitmask', 3],
  ]);

  const opened = [{ ident: 'rp-late', event: 'session.opened', protocol: 'jt808' as const }];
  await db.transaction((tx) => noteProtocols(tx, opened, new Map([['rp-late', 'rp-late']])));
  expect(await keys()).toEqual([
    ['jt808.0x02', 505],
    ['jt808.status', 3],
  ]);
  const formulas = async () =>
    Object.fromEntries(
      (await db.select().from(sensor).where(eq(sensor.vehicleId, 'rp-late'))).map((s) => [
        s.id,
        s.formula,
      ]),
    );
  expect(await formulas()).toMatchObject({
    extra: '(jt808.0x02 / 10)',
    ignition: '(bit(jt808.status, 1) ?? engine.ignition.status)',
  });
  expect(await readings('rp-late')).toEqual(was);
  /// A second pass reads the same: a fallback already in a formula is not wrapped again.
  const once = await formulas();
  await db.execute(sql`SELECT app.rename_params('rp-late', 'jt808', true)`);
  expect(await formulas()).toEqual(once);
});
