import { expect, it } from 'vitest';

const { db } = await import('../db/client.js');
const { event, vehicle } = await import('../db/schema.js');
const { parseSpec, runReport, runSpec } = await import('./dashboards/report.js');
const { createUnitGroup } = await import('./fleet/unitGroups.js');

await db.insert(vehicle).values([
  { id: 'a', ident: 'cam-a', name: 'Van A' },
  { id: 'b', ident: 'cam-b', name: 'Truck B' },
  { id: 'c', ident: 'cam-c', name: 'Car C' },
]);
/// Van A is a van and at the depot, Truck B only at the depot, Car C in no group at all.
await createUnitGroup({ name: 'Vans', unitIds: ['a'] });
const depot = await createUnitGroup({ name: 'Depot', unitIds: ['a', 'b'] });
const empty = await createUnitGroup({ name: 'Empty' });

let made = 0;
for (const [vehicleId, count] of [
  ['a', 2],
  ['b', 3],
  ['c', 1],
] as const) {
  for (let i = 0; i < count; i += 1) {
    made += 1;
    await db.insert(event).values({
      id: `ev-${made}`,
      key: `key-${made}`,
      ident: `cam-${vehicleId}`,
      vehicleId,
      type: 'sos',
      occurredAt: new Date('2026-03-02T09:00:00Z'),
      receivedAt: new Date('2026-03-02T09:00:00Z'),
    });
  }
}

const WINDOW = { from: '2026-03-02', to: '2026-03-02' };
const answer = async (spec: unknown) => {
  const parsed = parseSpec(spec);
  if ('error' in parsed) throw new Error(parsed.error);
  return await runSpec(parsed.spec, 'UTC');
};

it('counts a unit under every group it is in, and once in the totals', async () => {
  const result = await answer({
    source: 'events',
    window: WINDOW,
    groupBy: [{ field: 'unitGroup' }],
    metrics: [{ field: 'events', agg: 'sum', as: 'events' }],
    sort: [{ by: 'unitGroup' }],
    totals: { on: 'unitGroup', label: 'Fleet', of: ['events'] },
  });
  expect(result.rows).toEqual([
    { events: 1 },
    { unitGroup: 'Depot', events: 5 },
    { unitGroup: 'Vans', events: 2 },
  ]);
  /// 1 + 5 + 2 is 8, but the fleet raised 6: Van A's two are under both of its groups.
  expect(result.totals).toEqual({ unitGroup: 'Fleet', events: 6 });
});

it('counts the units of each group off the units source', async () => {
  const result = await answer({
    source: 'units',
    window: WINDOW,
    groupBy: [{ field: 'unitGroup' }],
    metrics: [{ field: 'unitId', agg: 'count', as: 'units' }],
    sort: [{ by: 'unitGroup' }],
  });
  expect(result.rows).toEqual([
    { units: 1 },
    { unitGroup: 'Depot', units: 2 },
    { unitGroup: 'Vans', units: 1 },
  ]);
});

it('keeps the members of a group a filter names, and shows a unit its groups', async () => {
  const kept = await answer({
    source: 'units',
    window: WINDOW,
    filter: [{ field: 'unitGroup', op: '=', value: 'Depot' }],
    columns: ['unit', 'unitGroup'],
    sort: [{ by: 'unit' }],
  });
  expect(kept.rows.map(({ unit, unitGroup }) => ({ unit, unitGroup }))).toEqual([
    { unit: 'Truck B', unitGroup: 'Depot' },
    { unit: 'Van A', unitGroup: 'Depot, Vans' },
  ]);
  const outside = await answer({
    source: 'units',
    window: WINDOW,
    filter: [{ field: 'unitGroup', op: '!=', value: 'Depot' }],
    columns: ['unit'],
  });
  expect(outside.rows.map((row) => row.unit)).toEqual(['Car C']);
});

it('answers a canned report over a group with its members, and over an empty group with nothing', async () => {
  if ('error' in depot || 'error' in empty) throw new Error('groups not made');
  const asked = (groupIds: string[]) => ({
    template: 'utilization',
    ...WINDOW,
    unitIds: [],
    groupIds,
    groupBy: 'unit',
    columns: [],
  });
  const atDepot = await runReport(asked([depot.id]), 'UTC');
  if ('error' in atDepot) throw new Error(atDepot.error);
  expect(atDepot.rows.map((row) => row.unit).sort()).toEqual(['Truck B', 'Van A']);
  const none = await runReport(asked([empty.id]), 'UTC');
  if ('error' in none) throw new Error(none.error);
  expect(none.rows).toEqual([]);
});
