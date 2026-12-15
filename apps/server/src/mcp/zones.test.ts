// The zone tools: an agent draws, lists, replaces and drops a zone as a person does in Settings, a
// retry under one key draws one zone, and every write is audited under the key's name.
import { expect, it } from 'vitest';

const { db } = await import('../db/client.js');
const { audit, calcState, vehicle } = await import('../db/schema.js');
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

/// The engine's state for a visit the unit has open in each of these zones.
const inside = (unitId: string, zoneIds: string[]) =>
  db.insert(calcState).values({
    deviceKey: unitId,
    name: 'interval:geofence-visit',
    state: Object.fromEntries(zoneIds.map((id) => [id, { openedAt: new Date().toISOString() }])),
  });

const depot = {
  name: 'Depot',
  colour: '#336699',
  shape: { kind: 'circle', lat: 59.34, lon: 18.06, radiusM: 150 },
};

it('draws a zone once under one key, lists it with the units inside, replaces and drops it', async () => {
  const made = await run('save_zone', { ...depot, idempotencyKey: 'z-1' });
  /// Nobody is inside until the sweep replays the new zone over the unit's history.
  expect(made.data).toMatchObject({
    name: 'Depot',
    unitsInside: 0,
    unitGroups: [],
    zoneGroups: [],
  });
  const again = await run('save_zone', { ...depot, idempotencyKey: 'z-1' });
  expect(again.data.id).toBe(made.data.id);
  const id = String(made.data.id);
  await inside('veh-1', [id]);

  /// The unit reads name the zone the unit stands in.
  const units = await run('list_units', { fields: ['id', 'zones'] });
  expect(units.data).toMatchObject({ rows: [{ id: 'veh-1', zones: [{ id, name: 'Depot' }] }] });

  const listed = await run('list_zones', {});
  expect(listed.data).toMatchObject({ total: 1, rows: [{ id, unitsInside: 1 }] });
  await db.delete(calcState);

  const moved = await run('save_zone', {
    ...depot,
    zoneId: id,
    shape: { kind: 'circle', lat: 59.5, lon: 18.06, radiusM: 150 },
  });
  expect(moved.data).toMatchObject({ id, shape: { lat: 59.5 } });
  expect((await run('save_zone', { ...depot, zoneId: 'nope' })).err.code).toBe('not_found');
  expect((await run('save_zone', { ...depot, unitGroups: ['nope'] })).err.code).toBe('bad_request');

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

it('makes, lists, refills and drops a zone group, and a line zone joins it from save_zone', async () => {
  const made = await run('save_zone_group', { name: 'Roads', idempotencyKey: 'zg-1' });
  expect(made.data).toMatchObject({ name: 'Roads', zoneIds: [] });
  const groupId = String(made.data.id);
  expect((await run('save_zone_group', { name: 'roads' })).err.code).toBe('bad_request');
  expect((await run('save_zone_group', { groupId: 'nope', name: 'X' })).err.code).toBe('not_found');

  const shape = {
    kind: 'line',
    points: [
      { lat: 59.34, lon: 18.05 },
      { lat: 59.34, lon: 18.07 },
    ],
    widthM: 20,
  };
  const road = await run('save_zone', {
    ...depot,
    name: 'Road',
    shape,
    zoneGroups: [groupId],
    idempotencyKey: 'z-4',
  });
  expect(road.data).toMatchObject({ shape, zoneGroups: [groupId] });
  const listed = await run('list_zone_groups', {});
  expect(listed.data).toMatchObject({ total: 1, rows: [{ id: groupId, zoneIds: [road.data.id] }] });

  const emptied = await run('save_zone_group', { groupId, zoneIds: [] });
  expect(emptied.data).toMatchObject({ id: groupId, zoneIds: [] });
  expect((await run('delete_zone_group', { groupId })).data).toEqual({
    id: groupId,
    name: 'Roads',
  });
  expect((await run('delete_zone_group', { groupId })).err.code).toBe('not_found');

  const actions = (await db.select().from(audit))
    .map((row) => row.action)
    .filter((one) => one.startsWith('zone-groups.'));
  expect(actions).toEqual(['zone-groups.create', 'zone-groups.update', 'zone-groups.delete']);
});
