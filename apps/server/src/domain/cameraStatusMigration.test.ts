// A report or a screen saved while cameras could be not_working reads as attention once the status
// is gone, and nothing else it holds moves.
import { readFileSync } from 'node:fs';
import { eq, sql } from 'drizzle-orm';
import { expect, it } from 'vitest';

const { db } = await import('../db/client.js');
const { dashboard, savedReport } = await import('../db/schema.js');

it('moves a stored not_working filter onto attention and leaves the rest as it was', async () => {
  const filter = (value: string) => [{ field: 'cameraStatus', op: '=', value }];
  const either = (value: string[]) => [{ field: 'cameraStatus', op: 'in', value }];
  const query = (value: string) => ({
    spec: { source: 'units', window: { from: '2026-12-01', to: '2026-12-07' } },
    filter: filter(value),
    note: 'not_working cameras',
  });
  await db.insert(savedReport).values([
    { id: 'cs-old', name: 'Dead cameras', query: query('not_working') as never },
    { id: 'cs-kept', name: 'Covered', query: query('working') as never },
    {
      id: 'cs-both',
      name: 'Trouble',
      query: { filter: either(['attention', 'off', 'not_working']) },
    },
    { id: 'cs-twice', name: 'Twice', query: { rows: ['working', 'working', 'not_working'] } },
  ]);
  await db.insert(dashboard).values({
    id: 'cs-board',
    name: 'Cameras',
    definition: { widgets: [{ query: { filter: filter('not_working') } }] } as never,
  });

  const file = new URL('../../drizzle/0013_camera_not_working.sql', import.meta.url);
  await db.transaction(async (tx) => {
    for (const statement of readFileSync(file, 'utf8').split('--> statement-breakpoint'))
      await tx.execute(sql.raw(statement));
  });

  const stored = async (id: string) =>
    (await db.select().from(savedReport).where(eq(savedReport.id, id)))[0]?.query;
  expect(await stored('cs-old')).toEqual(query('attention'));
  expect(await stored('cs-kept')).toEqual(query('working'));
  /// Both statuses in one list become one attention, and a list's other repeats stay as they were.
  expect(await stored('cs-both')).toEqual({ filter: either(['attention', 'off']) });
  expect(await stored('cs-twice')).toEqual({ rows: ['working', 'working', 'attention'] });
  const board = (await db.select().from(dashboard).where(eq(dashboard.id, 'cs-board')))[0];
  expect(board?.definition).toEqual({ widgets: [{ query: { filter: filter('attention') } }] });
});
