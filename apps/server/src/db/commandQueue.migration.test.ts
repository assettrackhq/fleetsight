// Commands stored while they still expired: one past its date is closed and never sent late, one
// that still waits goes on with no date, and what is settled keeps everything, in the trash too.
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { expect, it } from 'vitest';
import { unitCommand, vehicle } from './schema.js';

const { db: app } = await import('./client.js');
await import('../domain/fleet/index.js');
const { putInTrash, restoreFromTrash } = await import('../domain/trash/index.js');

const folder = join(import.meta.dirname, '../../drizzle');
const STATES = ['queued', 'sent', 'answered', 'failed', 'expired', 'cancelled'];

/// The migrations up to 0069: the migrator applies only what its journal names.
function before(): string {
  const dir = mkdtempSync(join(tmpdir(), 'routly-command-queue-'));
  cpSync(folder, dir, { recursive: true });
  const file = join(dir, 'meta/_journal.json');
  const journal = JSON.parse(readFileSync(file, 'utf8')) as { entries: { idx: number }[] };
  journal.entries = journal.entries.filter((one) => one.idx < 70);
  writeFileSync(file, JSON.stringify(journal));
  return dir;
}

it('closes what was past its date and lets the rest wait without one', async () => {
  const client = new PGlite();
  try {
    const db = drizzle(client);
    await migrate(db, { migrationsFolder: before() });
    await client.exec(`
      insert into organization (id, name) values ('q-a', 'A'), ('q-b', 'B');
      insert into vehicle (org_id, id, ident, name) values
        ('q-a', 'unit-a', 'unit-a', 'A'), ('q-b', 'unit-b', 'unit-b', 'B');
      insert into unit_command (org_id, id, vehicle_id, name, state, expires_at)
        select 'q-' || o, o || '-' || s || '-' || w, 'unit-' || o, 'reboot', s,
          now() + case w when 'past' then interval '-1 hour' else interval '1 hour' end
        from unnest(array['a', 'b']) o, unnest(array['${STATES.join("','")}']) s,
          unnest(array['past', 'future']) w;
      insert into trash (org_id, id, kind, record_id, label, rows, deleted_by_name, purge_after)
        select 'q-b', 'binned', 'vehicle', 'gone', 'Gone', jsonb_build_object(
          'vehicle', '[{"id": "gone"}]'::jsonb,
          'unit_command', jsonb_agg(to_jsonb(c) order by c.id)), 'Ada', now() + interval '9 days'
        from unit_command c where org_id = 'q-b';
      insert into trash (org_id, id, kind, record_id, label, rows, deleted_by_name, purge_after) values
        ('q-a', 'quiet', 'vehicle', 'quiet', 'Quiet', '{"vehicle": [], "unit_command": []}', 'Ada', now()),
        ('q-a', 'older', 'vehicle', 'older', 'Older', '{"vehicle": []}', 'Ada', now());
    `);
    const read = async () => {
      const live = await client.query<{ id: string; state: string; expires_at: string | null }>(
        'select id, state, to_jsonb(expires_at) as expires_at from unit_command order by id',
      );
      const binned = await client.query<{ rows: Record<string, typeof live.rows> }>(
        'select rows from trash order by id',
      );
      return { live: live.rows, trash: binned.rows.map((one) => one.rows) };
    };
    const old = await read();
    await migrate(db, { migrationsFolder: folder });
    const now = await read();

    const expected = (rows: typeof old.live) =>
      rows.map((row) => {
        if (!['queued', 'sent'].includes(row.state)) return row;
        return row.id.endsWith('past')
          ? { ...row, state: 'expired' }
          : { ...row, expires_at: null };
      });
    expect(now.live).toHaveLength(2 * 2 * STATES.length);
    expect(now.live).toEqual(expected(old.live));
    const [binned, older, quiet] = old.trash;
    expect(binned?.unit_command).toHaveLength(2 * STATES.length);
    expect(now.trash).toEqual([
      { ...binned, unit_command: expected(binned!.unit_command!) },
      older,
      quiet,
    ]);
  } finally {
    await client.close();
  }
}, 60_000);

it('gives a deleted unit back with its waiting command waiting and its expired one expired', async () => {
  const [past, future] = [new Date(Date.now() - 60_000), new Date(Date.now() + 60_000)];
  await app.insert(vehicle).values({ id: 'binned-unit', ident: 'binned-unit', name: 'Van' });
  await app.insert(unitCommand).values([
    { id: 'was-late', vehicleId: 'binned-unit', name: 'reboot', expiresAt: past },
    { id: 'still-waits', vehicleId: 'binned-unit', name: 'reboot', expiresAt: future },
  ]);
  const item = await putInTrash('vehicle', 'binned-unit', { id: null, name: 'Ada' });
  expect(await app.select().from(unitCommand)).toEqual([]);

  /// The data part alone: this database already has the new column.
  const [, data] = readFileSync(join(folder, '0070_cooing_skaar.sql'), 'utf8').split(
    /(?=SET LOCAL ROLE)/,
  );
  await app.transaction(async (tx) => {
    for (const statement of data!.split('--> statement-breakpoint'))
      await tx.execute(sql.raw(statement));
  });

  expect(await restoreFromTrash(item!.id)).toMatchObject({ item: { recordId: 'binned-unit' } });
  const back = await app.select().from(unitCommand).orderBy(unitCommand.id);
  expect(back.map(({ id, state, expiresAt }) => ({ id, state, expiresAt }))).toEqual([
    { id: 'still-waits', state: 'queued', expiresAt: null },
    { id: 'was-late', state: 'expired', expiresAt: past },
  ]);
});
