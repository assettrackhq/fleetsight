// A database migrated up to the migration before the N9M defaults grow: existing N9M units get
// the alarm and card sensors once, keeping their own sensors and templates, and other protocols
// stay as they were.
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { describe, expect, it } from 'vitest';
import { compileSet } from '../domain/sensors/compile.js';
import { withDefaults } from '../domain/sensors/defaults.js';
import { evaluateAlong } from '../domain/sensors/evaluate.js';

const folder = fileURLToPath(new URL('../../drizzle', import.meta.url));
const PREVIOUS = 58;
const SHUTDOWN = 'if(shutdown.alarm, 1, shutdown.alarm)';

/// A copy of the migrations folder that stops after the migration with index `last`.
function upTo(last: number): string {
  const dir = mkdtempSync(join(tmpdir(), 'routly-migrations-'));
  mkdirSync(join(dir, 'meta'));
  const journal = JSON.parse(readFileSync(join(folder, 'meta/_journal.json'), 'utf8')) as {
    entries: { idx: number; tag: string }[];
  };
  journal.entries = journal.entries.filter((e) => e.idx <= last);
  for (const e of journal.entries) cpSync(join(folder, `${e.tag}.sql`), join(dir, `${e.tag}.sql`));
  writeFileSync(join(dir, 'meta/_journal.json'), JSON.stringify(journal));
  return dir;
}

// The install history really did contain 0059's original shutdown defaults; current SQL files
// cannot replay those onto an upgraded database. Only the copy under test is made historical.
function legacy59(): string {
  const dir = upTo(59);
  const file = join(dir, '0059_n9m_sensors.sql');
  const source = readFileSync(file, 'utf8');
  expect(source.split(SHUTDOWN)).toHaveLength(3);
  writeFileSync(file, source.replaceAll(SHUTDOWN, 'shutdown.alarm ?? false'));
  return dir;
}

function shutdownSemantics(formula: string) {
  const set = compileSet([
    withDefaults({ id: 'shutdown', name: 'Power off', type: 'customDigital', formula }),
  ]);
  if ('error' in set) throw new Error(set.error);
  return {
    unknown: evaluateAlong(set, [{ at: new Date(0), params: {}, keys: new Set() }])[0]?.get(
      'shutdown',
    ),
    false: evaluateAlong(set, [
      { at: new Date(0), params: { 'shutdown.alarm': false }, keys: new Set(['shutdown.alarm']) },
    ])[0]?.get('shutdown'),
    true: evaluateAlong(set, [
      { at: new Date(0), params: { 'shutdown.alarm': true }, keys: new Set(['shutdown.alarm']) },
    ])[0]?.get('shutdown'),
  };
}

type SensorRow = {
  id: string;
  vehicle_id: string;
  name: string;
  type: string;
  formula: string;
  unit: string;
  icon: string;
  digital: unknown;
};

const NEW = [
  'gnssFailure',
  'shutdown',
  'videoLoss',
  'videoBlind',
  'lowVoltage',
  'emergency',
  'storage',
  'card1Free',
  'card2Free',
];

const SINGLE = new Set(['ignition', 'mileage', 'engineHours', 'storage']);

async function sensorsOf(client: PGlite, vehicleId: string): Promise<SensorRow[]> {
  return (
    await client.query<SensorRow>(
      `select id, vehicle_id, name, type, formula, unit, icon, digital
       from sensor where vehicle_id = $1 order by position, id`,
      [vehicleId],
    )
  ).rows;
}

function noDuplicates(own: SensorRow[], template: { name: string; type: string }[]) {
  const names = [...own, ...template].map((s) => s.name.toLowerCase());
  expect(new Set(names).size).toBe(names.length);
  const singles = [...own, ...template].filter((s) => SINGLE.has(s.type)).map((s) => s.type);
  expect(new Set(singles).size).toBe(singles.length);
}

describe('N9M default sensor migration', () => {
  it('extends existing N9M units once, respects clashes, templates and the limit, and leaves other protocols alone', async () => {
    const client = new PGlite();
    const db = drizzle(client);
    try {
      await migrate(db, { migrationsFolder: upTo(PREVIOUS) });
      await client.exec(`
        insert into organization (id, name) values ('m-a', 'A'), ('m-b', 'B'), ('m-c', 'C');
        update sensor_template set name = 'Renamed N9M' where org_id = 'm-c' and id = 'n9m';
        insert into vehicle (org_id, id, ident, name, protocol, expected_protocol) values
          ('m-a', 'plain', 'plain', 'Plain', 'n9m', null),
          ('m-a', 'expected', 'expected', 'Expected', null, 'n9m'),
          ('m-a', 'own', 'own', 'Own', 'n9m', null),
          ('m-a', 'other-template', 'other-template', 'Other template', 'n9m', null),
          ('m-a', 'on-n9m-template', 'on-n9m-template', 'On N9M template', 'n9m', null),
          ('m-b', 'on-changed-template', 'on-changed-template', 'Changed', 'n9m', null),
          ('m-a', 'limit', 'limit', 'Limit', 'n9m', null),
          ('m-a', 'jt808-unit', 'jt808-unit', 'JT808', 'jt808', null),
          ('m-a', 'teltonika-expected-n9m', 'teltonika-expected-n9m', 'Teltonika', 'teltonika', 'n9m');

        insert into sensor (org_id, vehicle_id, id, position, name, type, formula, unit, icon, digital) values
          ('m-a', 'own', 'mine-loss', 10, 'Video loss', 'customDigital', 'io.loss', '', 'power', null),
          ('m-a', 'own', 'mine-card', 11, 'My card', 'storage', 'io.card', '', 'hardDrive', null),
          ('m-a', 'own', 'mine-gps', 12, 'GPS FAILURE', 'customDigital', 'io.gps', '', 'power', null);

        delete from sensor where vehicle_id = 'other-template' and id in ('ignition', 'signal');
        update vehicle set sensor_template_id = 'eh26' where id = 'other-template';

        delete from sensor where vehicle_id = 'on-n9m-template' and id in ('ignition', 'signal', 'power');
        update vehicle set sensor_template_id = 'n9m' where id = 'on-n9m-template';

        delete from sensor where vehicle_id = 'on-changed-template' and id in ('ignition', 'signal', 'power');
        update sensor_template_entry set name = 'Signal changed'
          where org_id = 'm-b' and template_id = 'n9m' and id = 'signal';
        update vehicle set sensor_template_id = 'n9m' where id = 'on-changed-template';

        insert into sensor (org_id, vehicle_id, id, position, name, type, formula, unit, icon, digital)
          select 'm-a', 'limit', 'filler-' || n, 20 + n, 'Filler ' || n, 'custom', 'io.f', '', 'dot', null
          from generate_series(1, 55) n;

        insert into sensor_template (org_id, id, name) values ('m-a', 'lenses', 'Lenses');
        insert into sensor_template_entry (org_id, template_id, id, position, name, type, formulas, unit, icon)
          select 'm-a', 'lenses', 'lens', 0, 'Lens', 'custom', array_agg('io.lens' || n), '', 'dot'
          from generate_series(1, 16) n;
        insert into vehicle (org_id, id, ident, name, protocol, sensor_template_id)
          values ('m-a', 'on-lenses', 'on-lenses', 'On lenses', 'n9m', 'lenses');
        delete from sensor where vehicle_id = 'on-lenses';
        insert into sensor (org_id, vehicle_id, id, position, name, type, formula, unit, icon, digital)
          select 'm-a', 'on-lenses', 'filler-' || n, 20 + n, 'Filler ' || n, 'custom', 'io.f', '', 'dot', null
          from generate_series(1, 44) n;
      `);
      const beforeOther = await sensorsOf(client, 'jt808-unit');
      const beforeTeltonika = await sensorsOf(client, 'teltonika-expected-n9m');

      await migrate(db, { migrationsFolder: folder });

      const shutdown = (rows: SensorRow[]) => rows.find((s) => s.id === 'shutdown')?.formula;
      expect(shutdown(await sensorsOf(client, 'plain'))).toBe(SHUTDOWN);
      expect(shutdown(await sensorsOf(client, 'on-changed-template'))).toBe(SHUTDOWN);
      expect(shutdown(await sensorsOf(client, 'jt808-unit'))).toBeUndefined();
      expect(
        (
          await client.query<{ formulas: string[] }>(
            `select formulas from sensor_template_entry
             where org_id = 'm-a' and template_id = 'n9m' and id = 'shutdown'`,
          )
        ).rows[0]?.formulas,
      ).toEqual([SHUTDOWN]);

      expect((await sensorsOf(client, 'plain')).map((s) => s.id)).toEqual([
        'speed',
        'ignition',
        'satellites',
        'signal',
        'altitude',
        'heading',
        'power',
        ...NEW,
      ]);
      expect((await sensorsOf(client, 'expected')).map((s) => s.id)).toEqual([
        'speed',
        'ignition',
        'satellites',
        'signal',
        'altitude',
        'heading',
        'power',
        ...NEW,
      ]);

      const own = await sensorsOf(client, 'own');
      expect(own.map((s) => s.id).sort()).toEqual(
        [
          'speed',
          'ignition',
          'satellites',
          'signal',
          'altitude',
          'heading',
          'power',
          'mine-loss',
          'mine-card',
          'mine-gps',
          'shutdown',
          'videoBlind',
          'lowVoltage',
          'emergency',
          'card1Free',
          'card2Free',
        ].sort(),
      );

      const other = await sensorsOf(client, 'other-template');
      expect(other.map((s) => s.id)).toEqual([
        'speed',
        'satellites',
        'altitude',
        'heading',
        'power',
        ...NEW.filter((id) => id !== 'storage'),
      ]);
      const otherTemplate = await client.query<{ id: string }>(
        `select id from vehicle where id = 'other-template'`,
      );
      expect(otherTemplate.rows[0]?.id).toBe('other-template');
      expect(
        (
          await client.query<{ sensor_template_id: string | null }>(
            `select sensor_template_id from vehicle where id = 'other-template'`,
          )
        ).rows[0]?.sensor_template_id,
      ).toBe('eh26');

      const onN9m = await sensorsOf(client, 'on-n9m-template');
      expect(onN9m.map((s) => s.id)).toEqual(['speed', 'satellites', 'altitude', 'heading']);
      expect(
        (
          await client.query<{ sensor_template_id: string | null }>(
            `select sensor_template_id from vehicle where id = 'on-n9m-template'`,
          )
        ).rows[0]?.sensor_template_id,
      ).toBe('n9m');
      const n9mEntries = (
        await client.query<{ id: string; name: string; type: string }>(
          `select id, name, type from sensor_template_entry
           where org_id = 'm-a' and template_id = 'n9m' order by position`,
        )
      ).rows;
      expect(n9mEntries.map((e) => e.id)).toEqual(['ignition', 'signal', 'power', ...NEW]);
      noDuplicates(onN9m, n9mEntries);
      const renamedEntries = (
        await client.query<{ id: string }>(
          `select id from sensor_template_entry
           where org_id = 'm-c' and template_id = 'n9m' order by position`,
        )
      ).rows;
      expect(renamedEntries.map((e) => e.id)).toEqual(['ignition', 'signal', 'power']);

      const changedEntries = (
        await client.query<{ id: string; name: string; type: string }>(
          `select id, name, type from sensor_template_entry
           where org_id = 'm-b' and template_id = 'n9m' order by position`,
        )
      ).rows;
      expect(changedEntries.map((e) => e.id)).toEqual(['ignition', 'signal', 'power']);
      const onChanged = await sensorsOf(client, 'on-changed-template');
      expect(onChanged.map((s) => s.id)).toEqual([
        'speed',
        'satellites',
        'altitude',
        'heading',
        ...NEW,
      ]);
      expect(
        (
          await client.query<{ sensor_template_id: string | null }>(
            `select sensor_template_id from vehicle where id = 'on-changed-template'`,
          )
        ).rows[0]?.sensor_template_id,
      ).toBe('n9m');
      noDuplicates(onChanged, changedEntries);

      const limited = await sensorsOf(client, 'limit');
      expect(limited).toHaveLength(64);
      expect(limited.map((s) => s.id)).toEqual(expect.arrayContaining(['gnssFailure', 'shutdown']));
      expect(limited.some((s) => s.id === 'storage')).toBe(false);

      // An entry counts once per formula: 44 own sensors and 16 lenses leave room for four.
      expect(await sensorsOf(client, 'on-lenses')).toHaveLength(48);

      expect(await sensorsOf(client, 'jt808-unit')).toEqual(beforeOther);
      expect(await sensorsOf(client, 'teltonika-expected-n9m')).toEqual(beforeTeltonika);
      expect(
        (await sensorsOf(client, 'teltonika-expected-n9m')).some((s) => s.id === 'gnssFailure'),
      ).toBe(false);
    } finally {
      await client.close();
    }
  }, 60_000);

  it('leaves a deleted n9m template deleted and does not clash with another template of that name', async () => {
    const client = new PGlite();
    const db = drizzle(client);
    try {
      await migrate(db, { migrationsFolder: upTo(PREVIOUS) });
      await client.exec(`
        insert into organization (id, name) values ('m-del', 'Deleted'), ('m-clash', 'Clash');
        delete from sensor_template where org_id = 'm-del' and id = 'n9m';
        delete from sensor_template where org_id = 'm-clash' and id = 'n9m';
        insert into sensor_template (org_id, id, name) values ('m-clash', 'custom', 'Streamax N9M');
        insert into sensor_template_entry (org_id, template_id, id, position, name, type, formulas, unit, icon)
          values ('m-clash', 'custom', 'otherEntry', 0, 'Other', 'custom', ARRAY['io.other'], '', 'dot');
        insert into vehicle (org_id, id, ident, name, protocol, sensor_template_id) values
          ('m-clash', 'clash-unit', 'clash-unit', 'Clash unit', 'n9m', 'custom'),
          ('m-del', 'del-unit', 'del-unit', 'Deleted unit', 'n9m', null);
      `);

      await migrate(db, { migrationsFolder: folder });

      const templates = async (org: string) =>
        (
          await client.query<{ id: string; name: string }>(
            `select id, name from sensor_template where org_id = $1 order by id`,
            [org],
          )
        ).rows;
      expect(await templates('m-del')).not.toContainEqual({ id: 'n9m', name: 'Streamax N9M' });
      expect(
        (
          await client.query(
            `select 1 from sensor_template_entry where org_id = 'm-del' and template_id = 'n9m'`,
          )
        ).rowCount,
      ).toBe(0);
      expect((await sensorsOf(client, 'del-unit')).map((s) => s.id)).toEqual([
        'speed',
        'ignition',
        'satellites',
        'signal',
        'altitude',
        'heading',
        'power',
        ...NEW,
      ]);

      expect(await templates('m-clash')).toContainEqual({
        id: 'custom',
        name: 'Streamax N9M',
      });
      expect(await templates('m-clash')).not.toContainEqual({
        id: 'n9m',
        name: 'Streamax N9M',
      });
      const customEntries = (
        await client.query<{ id: string }>(
          `select id from sensor_template_entry
           where org_id = 'm-clash' and template_id = 'custom' order by position`,
        )
      ).rows;
      expect(customEntries.map((e) => e.id)).toEqual(['otherEntry']);
      expect(
        (
          await client.query<{ sensor_template_id: string | null }>(
            `select sensor_template_id from vehicle where id = 'clash-unit'`,
          )
        ).rows[0]?.sensor_template_id,
      ).toBe('custom');
    } finally {
      await client.close();
    }
  }, 60_000);

  it('seeds new units and organisations with the extended set, and does not re-add a deleted sensor on a new session', async () => {
    const client = new PGlite();
    const db = drizzle(client);
    try {
      await migrate(db, { migrationsFolder: upTo(PREVIOUS) });
      await client.exec(`insert into organization (id, name) values ('m-d', 'D')`);
      await client.exec(`
        insert into vehicle (org_id, id, ident, name, protocol)
        values ('m-d', 'deleted', 'deleted', 'Deleted', 'n9m');
      `);
      await migrate(db, { migrationsFolder: folder });

      await client.exec(`
        insert into vehicle (org_id, id, ident, name, protocol)
        values ('m-d', 'fresh', 'fresh', 'Fresh', 'n9m');
        insert into organization (id, name) values ('m-new', 'New');
      `);
      expect((await sensorsOf(client, 'fresh')).map((s) => s.id)).toEqual([
        'speed',
        'ignition',
        'satellites',
        'signal',
        'altitude',
        'heading',
        'power',
        ...NEW,
      ]);
      const newOrgTemplate = (
        await client.query<{ id: string }>(
          `select id from sensor_template_entry
           where org_id = 'm-new' and template_id = 'n9m' order by position`,
        )
      ).rows;
      expect(newOrgTemplate.map((e) => e.id)).toEqual(['ignition', 'signal', 'power', ...NEW]);

      await client.exec(`delete from sensor where vehicle_id = 'deleted' and id = 'videoLoss'`);
      const changed = await client.query<{ changed: boolean }>(
        `select app.learn_sensors(org_id, id, 'n9m') as changed from vehicle where id = 'deleted'`,
      );
      expect(changed.rows[0]?.changed).toBe(false);
      const after = await sensorsOf(client, 'deleted');
      expect(after.some((s) => s.id === 'videoLoss')).toBe(false);
      expect(after).toHaveLength(15);
    } finally {
      await client.close();
    }
  }, 60_000);

  it('refreshes legacy seeding functions for post-upgrade units and organisations', async () => {
    const client = new PGlite();
    const db = drizzle(client);
    try {
      await migrate(db, { migrationsFolder: legacy59() });
      await client.exec(`
        insert into organization (id, name) values ('m-before', 'Before upgrade');
        insert into vehicle (org_id, id, ident, name, protocol)
        values ('m-before', 'before', 'before', 'Before upgrade', 'n9m');
      `);
      expect((await sensorsOf(client, 'before')).find((s) => s.id === 'shutdown')?.formula).toBe(
        'shutdown.alarm ?? false',
      );

      await migrate(db, { migrationsFolder: folder });
      await client.exec(`
        insert into organization (id, name) values ('m-after', 'After upgrade');
        insert into vehicle (org_id, id, ident, name, protocol)
        values ('m-after', 'fresh', 'fresh', 'Fresh unit', 'n9m');
      `);
      const defaultFormula = (await sensorsOf(client, 'fresh')).find(
        (s) => s.id === 'shutdown',
      )?.formula;
      const templateFormula = (
        await client.query<{ formulas: string[] }>(
          `select formulas from sensor_template_entry
           where org_id = 'm-after' and template_id = 'n9m' and id = 'shutdown'`,
        )
      ).rows[0]?.formulas[0];
      expect(defaultFormula).toBe(SHUTDOWN);
      expect(templateFormula).toBe(SHUTDOWN);
      expect(shutdownSemantics(defaultFormula ?? '')).toEqual({ unknown: null, false: 0, true: 1 });
      expect(shutdownSemantics(templateFormula ?? '')).toEqual({
        unknown: null,
        false: 0,
        true: 1,
      });
    } finally {
      await client.close();
    }
  }, 60_000);

  it('changes only the original shutdown default and never recreates a deleted sensor', async () => {
    const client = new PGlite();
    const db = drizzle(client);
    try {
      await migrate(db, { migrationsFolder: upTo(59) });
      await client.exec(`
        insert into organization (id, name) values ('m-shutdown', 'Shutdown defaults');
        insert into vehicle (org_id, id, ident, name, protocol) values
          ('m-shutdown', 'customised', 'customised', 'Customised', 'n9m'),
          ('m-shutdown', 'deleted', 'deleted', 'Deleted', 'n9m');
        update sensor set formula = 'shutdown.alarm ?? true' where vehicle_id = 'customised';
        delete from sensor where vehicle_id = 'deleted' and id = 'shutdown';
        update sensor_template_entry set formulas = ARRAY['shutdown.alarm ?? true']
          where org_id = 'm-shutdown' and template_id = 'n9m' and id = 'shutdown';
      `);
      await migrate(db, { migrationsFolder: folder });
      expect(
        (await sensorsOf(client, 'customised')).find((s) => s.id === 'shutdown')?.formula,
      ).toBe('shutdown.alarm ?? true');
      expect((await sensorsOf(client, 'deleted')).some((s) => s.id === 'shutdown')).toBe(false);
      expect(
        (
          await client.query<{ formulas: string[] }>(
            `select formulas from sensor_template_entry
             where org_id = 'm-shutdown' and template_id = 'n9m' and id = 'shutdown'`,
          )
        ).rows[0]?.formulas,
      ).toEqual(['shutdown.alarm ?? true']);
    } finally {
      await client.close();
    }
  }, 60_000);
});

describe('sensor-change report provenance migration', () => {
  it('preserves report, restoration and unchanged-report provenance across organisations', async () => {
    const client = new PGlite();
    const db = drizzle(client);
    try {
      await migrate(db, { migrationsFolder: upTo(67) });
      await client.exec(`
        insert into organization (id, name) values ('report-a', 'A'), ('report-b', 'B');
        insert into param_keys (org_id, ident, digest, keys) values
          ('report-a', 'shared', 'a-carried', array['din.1']),
          ('report-a', 'shared', 'a-omitted', array[]::text[]),
          ('report-b', 'shared', 'b-other', array['other.key']);
        insert into telemetry (org_id, ident, at, keys_id)
          select 'report-a', 'shared', timestamptz '2026-05-04 08:00:00+00', id
          from param_keys where org_id = 'report-a' and digest = 'a-carried';
        insert into telemetry (org_id, ident, at, keys_id)
          select 'report-a', 'shared', timestamptz '2026-05-04 08:10:00+00', id
          from param_keys where org_id = 'report-a' and digest = 'a-omitted';
        insert into telemetry (org_id, ident, at, keys_id)
          select 'report-b', 'shared', timestamptz '2026-05-04 08:00:00+00', id
          from param_keys where org_id = 'report-b' and digest = 'b-other';
        insert into telemetry (org_id, ident, at) values
          ('report-a', 'shared', timestamptz '2026-05-04 08:20:00+00');
        insert into telemetry (org_id, ident, at, keys_id)
          select 'report-a', 'shared', timestamptz '2026-05-04 08:15:00+00', id
          from param_keys where org_id = 'report-a' and digest = 'a-carried';
        insert into telemetry (org_id, ident, at, keys_id)
          select 'report-a', 'shared', timestamptz '2026-05-04 08:25:00+00', id
          from param_keys where org_id = 'report-a' and digest = 'a-carried';
        insert into sensor_change (org_id, ident, key, at, value) values
          ('report-a', 'shared', 'din.1', timestamptz '2026-05-04 08:00:00+00', 'false'),
          ('report-a', 'shared', 'din.1', timestamptz '2026-05-04 08:10:00+00', 'false'),
          ('report-a', 'shared', 'din.1', timestamptz '2026-05-04 08:20:00+00', 'true'),
          ('report-a', 'shared', 'din.1', timestamptz '2026-05-04 08:30:00+00', 'true'),
          ('report-b', 'shared', 'din.1', timestamptz '2026-05-04 08:00:00+00', 'true'),
          ('report-b', 'shared', 'other.key', timestamptz '2026-05-04 08:00:00+00', 'true');
      `);

      await migrate(db, { migrationsFolder: folder });

      const rows = await client.query<{
        org: string;
        at: string;
        key: string;
        reported: boolean;
        confirmed: string | null;
      }>(
        `select org_id as org, to_char(at at time zone 'UTC', 'HH24:MI') as at, key, reported,
           to_char(confirmed_at at time zone 'UTC', 'HH24:MI') as confirmed
         from sensor_change order by org_id, at, key`,
      );
      expect(rows.rows).toEqual([
        { org: 'report-a', at: '08:00', key: 'din.1', reported: true, confirmed: null },
        { org: 'report-a', at: '08:10', key: 'din.1', reported: false, confirmed: null },
        { org: 'report-a', at: '08:20', key: 'din.1', reported: true, confirmed: '08:25' },
        { org: 'report-a', at: '08:30', key: 'din.1', reported: true, confirmed: null },
        { org: 'report-b', at: '08:00', key: 'din.1', reported: false, confirmed: null },
        { org: 'report-b', at: '08:00', key: 'other.key', reported: true, confirmed: null },
      ]);
    } finally {
      await client.close();
    }
  }, 60_000);
});
