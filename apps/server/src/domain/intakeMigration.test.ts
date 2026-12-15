// The intake setting is gone in code, and the migration takes its stored row with it; every other
// setting stays as it was.
import { readFileSync } from 'node:fs';
import { sql } from 'drizzle-orm';
import { expect, it } from 'vitest';

const { db } = await import('../db/client.js');
const { setting } = await import('../db/schema.js');

it('deletes the stored intake row and nothing else', async () => {
  await db.insert(setting).values([
    { key: 'intake', value: { types: [], minSeverity: 2, defaultAssigneeId: null, levels: {} } },
    { key: 'timezone', value: 'Europe/Stockholm' },
  ]);

  const file = new URL('../../drizzle/0025_drop_intake.sql', import.meta.url);
  await db.transaction(async (tx) => {
    for (const statement of readFileSync(file, 'utf8').split('--> statement-breakpoint'))
      await tx.execute(sql.raw(statement));
  });

  const keys = (await db.select().from(setting)).map((row) => row.key);
  expect(keys).not.toContain('intake');
  expect(keys).toContain('timezone');
});
