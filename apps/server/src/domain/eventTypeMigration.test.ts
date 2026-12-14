// Whatever was stored under the old event type names reads under the catalog's once the migration
// has run, a name held both ways keeps the new one, and nothing else moves.
import { readFileSync } from 'node:fs';
import { eq, sql } from 'drizzle-orm';
import { expect, it } from 'vitest';

const { db } = await import('../db/client.js');
const { dashboard, event, savedReport, setting, user } = await import('../db/schema.js');

it('moves every stored old event type onto the catalog name', async () => {
  const at = new Date('2026-12-01T08:00:00Z');
  const card = (key: string, type: string) => ({
    id: key,
    key,
    ident: 'i-1',
    type,
    occurredAt: at,
    receivedAt: at,
  });
  await db
    .insert(event)
    .values([card('et-1', 'harsh_braking'), card('et-2', 'speeding'), card('et-3', 'fatigue')]);
  await db.insert(setting).values([
    {
      key: 'intake',
      value: {
        types: ['harsh_cornering', 'overspeed', 'speeding', 'fatigue'],
        minSeverity: 2,
        defaultAssigneeId: null,
        levels: { harsh_acceleration: 'high', speeding: 'low', overspeed: 'critical' },
      },
    },
    { key: 'letters', value: { names: { harsh_braking: 'Hard stop', fatigue: 'Tired' } } },
    {
      key: 'unitViews',
      value: {
        views: [{ id: 'v', cards: [{ config: { only: { type: ['speeding'], kind: [] } } }] }],
      },
    },
  ]);
  await db.insert(user).values({
    id: 'et-u',
    email: 'et@example.com',
    passwordHash: 'x',
    notifying: {
      types: ['harsh_braking', 'fatigue'],
      mutes: [
        { unitId: null, type: 'speeding', until: null },
        { unitId: 'veh-1', type: null, until: null },
      ],
    },
  });
  const spec = (value: unknown) => ({
    source: 'events',
    filter: [{ field: 'type', op: Array.isArray(value) ? 'in' : '=', value }],
    metrics: [
      { field: 'id', agg: 'count', where: [{ field: 'type', op: '=', value: 'speeding' }] },
    ],
  });
  await db.insert(savedReport).values([
    { id: 'et-r1', name: 'One', query: spec('harsh_braking') as never },
    { id: 'et-r2', name: 'Many', query: spec(['speeding', 'overspeed', 'tow']) as never },
    {
      id: 'et-r3',
      name: 'Kept',
      query: { filter: [{ field: 'note', op: '=', value: 'speeding' }] } as never,
    },
  ]);
  await db.insert(dashboard).values({
    id: 'et-board',
    name: 'Driving',
    definition: {
      cards: [{ key: 'c', w: 6, h: 4, config: { data: 'events', only: { type: ['speeding'] } } }],
    } as never,
  });

  const file = new URL('../../drizzle/0017_event_type_names.sql', import.meta.url);
  await db.transaction(async (tx) => {
    for (const statement of readFileSync(file, 'utf8').split('--> statement-breakpoint'))
      await tx.execute(sql.raw(statement));
  });

  const types = await db.select({ id: event.id, type: event.type }).from(event);
  expect(Object.fromEntries(types.map((r) => [r.id, r.type]))).toEqual({
    'et-1': 'harsh_brake',
    'et-2': 'overspeed',
    'et-3': 'fatigue',
  });
  const stored = async (key: string) =>
    (await db.select().from(setting).where(eq(setting.key, key)))[0]?.value;
  expect(await stored('intake')).toEqual({
    types: ['harsh_corner', 'overspeed', 'fatigue'],
    minSeverity: 2,
    defaultAssigneeId: null,
    levels: { harsh_accel: 'high', overspeed: 'critical' },
  });
  expect(await stored('letters')).toEqual({
    names: { harsh_brake: 'Hard stop', fatigue: 'Tired' },
  });
  expect(await stored('unitViews')).toEqual({
    views: [{ id: 'v', cards: [{ config: { only: { type: ['overspeed'], kind: [] } } }] }],
  });
  const person = (await db.select().from(user).where(eq(user.id, 'et-u')))[0];
  expect(person?.notifying).toEqual({
    types: ['harsh_brake', 'fatigue'],
    mutes: [
      { unitId: null, type: 'overspeed', until: null },
      { unitId: 'veh-1', type: null, until: null },
    ],
  });
  const report = async (id: string) =>
    (await db.select().from(savedReport).where(eq(savedReport.id, id)))[0]?.query;
  const moved = (value: unknown) => ({
    ...spec(value),
    metrics: [
      { field: 'id', agg: 'count', where: [{ field: 'type', op: '=', value: 'overspeed' }] },
    ],
  });
  expect(await report('et-r1')).toEqual(moved('harsh_brake'));
  expect(await report('et-r2')).toEqual(moved(['overspeed', 'tow']));
  expect(await report('et-r3')).toEqual({
    filter: [{ field: 'note', op: '=', value: 'speeding' }],
  });
  const board = (await db.select().from(dashboard).where(eq(dashboard.id, 'et-board')))[0];
  expect(board?.definition).toEqual({
    cards: [{ key: 'c', w: 6, h: 4, config: { data: 'events', only: { type: ['overspeed'] } } }],
  });
});
