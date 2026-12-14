// The zone tools: an agent draws, lists, replaces and drops a zone as a person does in Settings, a
// retry under one key draws one zone, and every write is audited under the key's name.
import { expect, it } from 'vitest';

const { db } = await import('../db/client.js');
const { audit, vehicle } = await import('../db/schema.js');
const { WRITES } = await import('./writes/index.js');
const { READS } = await import('./tools/index.js');

const CALLER = {
  key: {
    id: 'key-1',
    name: 'Planner',
    role: 'owner',
    prefix: 'fsk_abcd1234',
    hash: 'h',
    createdBy: '',
    createdAt: new Date(),
    lastUsedAt: null,
    revokedAt: null,
    expiresAt: null,
  },
} as Parameters<(typeof WRITES)['save_zone']['run']>[1];

const run = async (tool: string, input: Record<string, unknown>) => {
  const shape = WRITES[tool] ?? READS[tool];
  if (!shape) throw new Error(`no tool ${tool}`);
  const answer = await shape.run(input, CALLER);
  return {
    data: (answer.structuredContent ?? {}) as Record<string, unknown>,
    err: (answer.structuredContent ?? {}) as { error?: string; code?: string },
  };
};

await db.insert(vehicle).values({
  id: 'veh-1',
  ident: 'cam-1',
  name: 'Van A',
  lat: 59.34,
  lon: 18.06,
  lastSeenAt: new Date(),
});

const depot = {
  name: 'Depot',
  colour: '#336699',
  shape: { kind: 'circle', lat: 59.34, lon: 18.06, radiusM: 150 },
};

it('draws a zone once under one key, lists it with the units inside, replaces and drops it', async () => {
  const made = await run('save_zone', { ...depot, idempotencyKey: 'z-1' });
  expect(made.data).toMatchObject({ name: 'Depot', unitsInside: 1, groups: [] });
  const again = await run('save_zone', { ...depot, idempotencyKey: 'z-1' });
  expect(again.data.id).toBe(made.data.id);
  const id = String(made.data.id);

  /// The unit reads name the zone the unit stands in.
  const units = await run('list_units', { fields: ['id', 'zones'] });
  expect(units.data).toMatchObject({ rows: [{ id: 'veh-1', zones: [{ id, name: 'Depot' }] }] });

  const listed = await run('list_zones', {});
  expect(listed.data).toMatchObject({ total: 1, rows: [{ id, unitsInside: 1 }] });

  const moved = await run('save_zone', {
    ...depot,
    zoneId: id,
    shape: { kind: 'circle', lat: 59.5, lon: 18.06, radiusM: 150 },
  });
  expect(moved.data).toMatchObject({ id, unitsInside: 0 });
  expect((await run('save_zone', { ...depot, zoneId: 'nope' })).err.code).toBe('not_found');
  expect((await run('save_zone', { ...depot, groups: ['nope'] })).err.code).toBe('bad_request');

  expect((await run('zone_visits', { zoneId: id })).data).toEqual({ rows: [], total: 0 });
  expect((await run('zone_visits', { zoneId: id, from: 'soon' })).err.code).toBe('bad_request');
  expect((await run('zone_visits', { zoneId: 'nope' })).err.code).toBe('not_found');

  expect((await run('delete_zone', { zoneId: id })).data).toEqual({ id, name: 'Depot' });
  expect((await run('delete_zone', { zoneId: id })).err.code).toBe('not_found');

  const rows = await db.select().from(audit);
  expect(rows.map((row) => row.action).filter((one) => one.startsWith('zones.'))).toEqual([
    'zones.create',
    'zones.replace',
    'zones.delete',
  ]);
  expect(rows.find((row) => row.action === 'zones.create')?.actorName).toBe('Planner');
});

it('draws a polygon of parts with holes, and says what a polygon is when one is refused', async () => {
  const box = (lat: number, lon: number, size: number) => [
    { lat, lon },
    { lat, lon: lon + size },
    { lat: lat + size, lon: lon + size },
    { lat: lat + size, lon },
  ];
  const shape = {
    kind: 'polygon',
    parts: [
      { points: box(59.33, 18.05, 0.02), holes: [box(59.335, 18.055, 0.01)] },
      { points: box(60, 18, 0.01), holes: [] },
    ],
  };
  const saved = await run('save_zone', { ...depot, name: 'Ring', shape, idempotencyKey: 'z-2' });
  expect(saved.data).toMatchObject({ name: 'Ring', shape, unitsInside: 0 });

  const crossing = {
    ...shape,
    parts: [shape.parts[0], { points: box(59.34, 18.06, 0.1), holes: [] }],
  };
  const refused = await run('save_zone', { ...depot, shape: crossing, idempotencyKey: 'z-3' });
  expect(refused.err).toMatchObject({
    code: 'bad_request',
    error: 'parts 1 and 2 touch or overlap; draw them apart',
    hint: expect.stringContaining('`holes`'),
  });
});
