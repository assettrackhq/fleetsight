// Every organisation has the EH26 template from the moment it exists: the trigger
// `organization_sensor_templates` seeds it, and the migration seeds those already there. A unit on a
// template reads the template's sensors ahead of its own.
import { readdirSync, readFileSync } from 'node:fs';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { beforeAll, expect, it } from 'vitest';

const { db } = await import('./client.js');
const { ORG, organization, sensorTemplate, sensorTemplateEntry, vehicle } = await import(
  './schema.js'
);
const { acrossOrgs, withOrg } = await import('./org.js');
const { compileSet, createSensor, listSensors, sensorsOf, templateSensors } = await import(
  '../domain/sensors/index.js'
);

const EH26 = [
  ['Ignition', 'ignition', 'bit(jt808.status, 1)', '', 'key', null],
  ['Mileage', 'mileage', 'jt808.0x01 / 10', 'km', 'milestone', null],
  ['Storage', 'storage', 'jt808.0x17 != 0', '', 'hardDrive', null],
  ['Signal', 'custom', 'jt808.0x30', '', 'signal', null],
];

const entriesOf = (org: string, template = 'eh26') =>
  acrossOrgs(async () =>
    (
      await db
        .select()
        .from(sensorTemplateEntry)
        .where(
          and(eq(sensorTemplateEntry.orgId, org), eq(sensorTemplateEntry.templateId, template)),
        )
        .orderBy(sensorTemplateEntry.position)
    ).map(({ orgId: _, templateId: __, position: ___, createdAt: ____, ...e }) => e),
  );
const templateReadings = async (org: string, id: string, name: string) =>
  templateSensors({ id, name, entries: await entriesOf(org, id) }, { detached: [] }).map((s) => [
    s.name,
    s.type,
    s.formula,
    s.unit,
    s.icon,
    s.channel,
  ]);
const eh26Of = (org: string) => templateReadings(org, 'eh26', 'JT/T 808 EH26');

beforeAll(() =>
  acrossOrgs(() =>
    db
      .insert(organization)
      .values([
        { id: 'tpl-a', name: 'A' },
        { id: 'tpl-b', name: 'B' },
      ])
      .onConflictDoNothing(),
  ),
);

it('gives a new organisation the Teltonika templates beside EH26', async () => {
  const ids = await acrossOrgs(async () =>
    (await db.select().from(sensorTemplate).where(eq(sensorTemplate.orgId, 'tpl-a')))
      .map((t) => t.id)
      .sort(),
  );
  expect(ids).toEqual(['eh26', 'fmb130', 'fmb920', 'fmc130', 'n9m']);
  const fmb920 = await acrossOrgs(async () =>
    (
      await db
        .select()
        .from(sensorTemplateEntry)
        .where(
          and(eq(sensorTemplateEntry.orgId, 'tpl-a'), eq(sensorTemplateEntry.templateId, 'fmb920')),
        )
        .orderBy(sensorTemplateEntry.position)
    ).map(({ id, name, type, formulas, unit, icon, digital }) => ({
      id,
      name,
      type,
      formulas,
      unit,
      icon,
      digital,
    })),
  );
  expect(fmb920).toEqual([
    {
      id: 'ignition',
      name: 'Ignition',
      type: 'ignition',
      formulas: ['teltonika.239 != 0'],
      unit: '',
      icon: 'key',
      digital: { on: { word: 'On', tone: 'neutral' }, off: { word: 'Off', tone: 'neutral' } },
    },
    {
      id: 'mileage',
      name: 'Mileage',
      type: 'mileage',
      formulas: ['teltonika.16 * 0.001'],
      unit: 'km',
      icon: 'milestone',
      digital: null,
    },
    {
      id: 'power',
      name: 'Power',
      type: 'custom',
      formulas: ['teltonika.66 * 0.001'],
      unit: 'V',
      icon: 'plug',
      digital: null,
    },
    {
      id: 'battery',
      name: 'Battery',
      type: 'custom',
      formulas: ['teltonika.67 * 0.001'],
      unit: 'V',
      icon: 'battery',
      digital: null,
    },
    {
      id: 'signal',
      name: 'Signal',
      type: 'custom',
      formulas: ['teltonika.21'],
      unit: '',
      icon: 'signal',
      digital: null,
    },
  ]);
});

it('gives a new organisation the EH26 template, and every formula of it compiles', async () => {
  expect(await eh26Of('tpl-a')).toEqual(EH26);
  const storage = (await entriesOf('tpl-a')).find((e) => e.id === 'storage');
  expect(storage?.digital).toEqual({
    on: { word: 'Fault', tone: 'red' },
    off: { word: 'OK', tone: 'neutral' },
  });
  const set = compileSet(
    templateSensors(
      { id: 'eh26', name: 'JT/T 808 EH26', entries: await entriesOf('tpl-a') },
      { detached: [] },
    ),
  );
  expect('error' in set ? set.error : null).toBeNull();
});

const N9M = [
  ['Ignition', 'ignition', 'engine.ignition.status', '', 'key', null],
  ['Signal', 'custom', 'gsm.signal.level', '', 'signal', null],
  ['Power', 'custom', 'external.powersource.voltage / 100', 'V', 'plug', null],
  ['GPS failure', 'customDigital', 'gnss.failure.alarm', '', 'power', null],
  ['Power off', 'customDigital', 'if(shutdown.alarm, 1, shutdown.alarm)', '', 'power', null],
  ['Video loss', 'customDigital', 'video.loss.alarm', '', 'power', null],
  ['Camera covered', 'customDigital', 'video.blind.alarm', '', 'power', null],
  ['Low voltage', 'customDigital', 'low.voltage.alarm', '', 'power', null],
  ['Emergency', 'customDigital', 'emergency.alarm', '', 'power', null],
  ['Storage', 'storage', 'storage.media.malfunction', '', 'hardDrive', null],
  [
    'Card 1 free space',
    'custom',
    'storage.media.free.size.1 / storage.media.total.size.1 * 100',
    '%',
    'hardDrive',
    null,
  ],
  [
    'Card 2 free space',
    'custom',
    'storage.media.free.size.2 / storage.media.total.size.2 * 100',
    '%',
    'hardDrive',
    null,
  ],
];

it('gives a new organisation the Streamax N9M template over names its recorder sends', async () => {
  expect(await templateReadings('tpl-a', 'n9m', 'Streamax N9M')).toEqual(N9M);
  const set = compileSet(
    templateSensors(
      { id: 'n9m', name: 'Streamax N9M', entries: await entriesOf('tpl-a', 'n9m') },
      { detached: [] },
    ),
  );
  expect('error' in set ? set.error : null).toBeNull();
});

it('seeds organisations already there from the migration, and a second run adds nothing', async () => {
  await acrossOrgs(() =>
    db.delete(sensorTemplate).where(inArray(sensorTemplate.orgId, [ORG, 'tpl-b'])),
  );
  expect(await eh26Of('tpl-b')).toEqual([]);
  const file = readdirSync(new URL('../../drizzle/', import.meta.url)).find((f) =>
    f.endsWith('_sensor_templates.sql'),
  );
  const all = readFileSync(new URL(`../../drizzle/${file}`, import.meta.url), 'utf8').split(
    '--> statement-breakpoint',
  );
  // Without the closing RESET ROLE, as in db/sensors.test.ts.
  const seed = all
    .slice(all.findIndex((s) => s.includes('SET LOCAL ROLE fs_system')))
    .filter((s) => !s.includes('RESET ROLE'));
  for (let run = 0; run < 2; run += 1) {
    await db.transaction(async (tx) => {
      for (const s of seed) await tx.execute(sql.raw(s));
    });
    expect(await eh26Of(ORG)).toEqual(EH26);
    expect(await eh26Of('tpl-b')).toEqual(EH26);
  }
});

it('backfills only N9M into an organisation that deleted seeded templates and entries', async () => {
  const org = 'tpl-deleted';
  await acrossOrgs(() =>
    db.insert(organization).values({ id: org, name: 'Deleted' }).onConflictDoNothing(),
  );
  await acrossOrgs(async () => {
    await db
      .delete(sensorTemplate)
      .where(and(eq(sensorTemplate.orgId, org), inArray(sensorTemplate.id, ['fmb920', 'n9m'])));
    await db
      .delete(sensorTemplateEntry)
      .where(
        and(
          eq(sensorTemplateEntry.orgId, org),
          eq(sensorTemplateEntry.templateId, 'eh26'),
          eq(sensorTemplateEntry.id, 'storage'),
        ),
      );
  });
  const templateIds = () =>
    acrossOrgs(async () =>
      (await db.select().from(sensorTemplate).where(eq(sensorTemplate.orgId, org)))
        .map((t) => t.id)
        .sort(),
    );
  expect(await templateIds()).not.toContain('fmb920');
  expect(await templateIds()).not.toContain('n9m');
  expect((await entriesOf(org)).map((e) => e.id)).not.toContain('storage');
  const file = readdirSync(new URL('../../drizzle/', import.meta.url)).find((f) =>
    f.endsWith('_n9m_template.sql'),
  );
  const all = readFileSync(new URL(`../../drizzle/${file}`, import.meta.url), 'utf8').split(
    '--> statement-breakpoint',
  );
  // Without the closing RESET ROLE, as in db/sensors.test.ts.
  const seed = all
    .slice(all.findIndex((s) => s.includes('SET LOCAL ROLE fs_system')))
    .filter((s) => !s.includes('RESET ROLE'));
  for (let run = 0; run < 2; run += 1) {
    await db.transaction(async (tx) => {
      for (const s of seed) await tx.execute(sql.raw(s));
    });
    expect(await templateIds()).not.toContain('fmb920');
    expect(await templateIds()).toContain('n9m');
    expect((await entriesOf(org)).map((e) => e.id)).not.toContain('storage');
    expect(await templateReadings(org, 'n9m', 'Streamax N9M')).toEqual(N9M.slice(0, 3));
  }
});

it("keeps one organisation's templates from another's", async () => {
  await withOrg('tpl-a', () => db.insert(sensorTemplate).values({ id: 'mine', name: 'Mine' }));
  const seen = await withOrg('tpl-b', () => db.select().from(sensorTemplate));
  expect(seen.map((t) => t.id).sort()).toEqual(['eh26', 'fmb130', 'fmb920', 'fmc130', 'n9m']);
  // A unit in B cannot follow A's template, even naming its id; B's own is fine.
  await expect(
    withOrg('tpl-b', () =>
      db.insert(vehicle).values({ id: 'tb-1', ident: 'tb-1', name: 'B', sensorTemplateId: 'mine' }),
    ),
  ).rejects.toMatchObject({ cause: { constraint: 'vehicle_sensor_template_fk' } });
  await withOrg('tpl-b', () =>
    db.insert(vehicle).values({ id: 'tb-2', ident: 'tb-2', name: 'B', sensorTemplateId: 'eh26' }),
  );
  // Entries too: each organisation sees its own EH26 entries, and a read across them keeps both.
  await withOrg('tpl-a', () =>
    db.insert(sensorTemplateEntry).values({
      templateId: 'mine',
      id: 'x',
      position: 0,
      name: 'X',
      type: 'custom',
      icon: 'dot',
      formulas: ['din.0'],
    }),
  );
  const orgsOf = (rows: { orgId: string }[]) => [...new Set(rows.map((r) => r.orgId))].sort();
  expect(orgsOf(await withOrg('tpl-b', () => db.select().from(sensorTemplateEntry)))).toEqual([
    'tpl-b',
  ]);
  const across = await acrossOrgs(() =>
    db
      .select()
      .from(sensorTemplateEntry)
      .where(inArray(sensorTemplateEntry.orgId, ['tpl-a', 'tpl-b'])),
  );
  expect(across.filter((e) => e.orgId === 'tpl-a').map((e) => e.id)).toContain('x');
  expect(across.filter((e) => e.orgId === 'tpl-b').map((e) => e.id)).not.toContain('x');
  // An entry gives at least one sensor.
  await expect(
    withOrg('tpl-a', () =>
      db.insert(sensorTemplateEntry).values({
        templateId: 'mine',
        id: 'y',
        position: 1,
        name: 'Y',
        type: 'custom',
        icon: 'dot',
        formulas: [],
      }),
    ),
  ).rejects.toMatchObject({ cause: { constraint: 'sensor_template_entry_formulas' } });
});

it("lists a unit's template sensors first, leaves a detached entry out, and keeps names unique", async () => {
  await db.insert(sensorTemplate).values({ id: 'bus', name: 'Bus' });
  const base = { unit: '', icon: 'power' as const, type: 'customDigital' as const };
  await db.insert(sensorTemplateEntry).values([
    {
      ...base,
      templateId: 'bus',
      id: 'belt',
      position: 0,
      name: 'Seat',
      formulas: ['din.0', 'din.1'],
    },
    { ...base, templateId: 'bus', id: 'door', position: 1, name: 'Door', formulas: ['din.2'] },
  ]);
  await db
    .insert(vehicle)
    .values({ id: 'tu-1', ident: 'tu-1', name: 'U', sensorTemplateId: 'bus' });

  const listed = await listSensors('tu-1');
  expect(listed?.template).toEqual({ id: 'bus', name: 'Bus' });
  const first = listed?.sensors.slice(0, 3).map((s) => [s.id, s.name, s.template?.name]);
  expect(first).toEqual([
    ['t.belt.1', 'Seat 1', 'Bus'],
    ['t.belt.2', 'Seat 2', 'Bus'],
    ['t.door.1', 'Door', 'Bus'],
  ]);
  expect(listed?.sensors.slice(3).every((s) => s.template === null)).toBe(true);

  expect(await createSensor('tu-1', { name: 'seat 2', type: 'custom', formula: 'ain.0' })).toEqual({
    error: 'seat 2: another sensor has this name',
  });

  await db
    .update(vehicle)
    .set({ sensorDetached: ['belt'] })
    .where(eq(vehicle.id, 'tu-1'));
  const after = (await sensorsOf(['tu-1'])).get('tu-1') ?? [];
  expect(after.filter((s) => s.template).map((s) => s.id)).toEqual(['t.door.1']);
});
