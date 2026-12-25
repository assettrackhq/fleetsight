import { sql } from 'drizzle-orm';
import { expect, it } from 'vitest';

const { rowsOf } = await import('./client.js');

it('keeps the canonical N9M page index narrow, ordered and C-collated', async () => {
  const rows = await rowsOf<{ definition: string; predicate: string | null }>(sql`
    select pg_get_indexdef(i.indexrelid) as definition,
      pg_get_expr(i.indpred, i.indrelid) as predicate
    from pg_index i
    where i.indexrelid = 'event_n9m_sensor_read'::regclass`);
  expect(rows).toEqual([
    {
      definition:
        "CREATE INDEX event_n9m_sensor_read ON public.event USING btree (org_id, ident, occurred_at, id COLLATE \"C\") WHERE ((source = 'n9m/105'::text) AND ((detail ->> 'alarm.type'::text) = '105'::text))",
      predicate: "((source = 'n9m/105'::text) AND ((detail ->> 'alarm.type'::text) = '105'::text))",
    },
  ]);
});
