import { describe, expect, it } from 'vitest';
import { createReports } from '../engine/index.js';
import { FLEET_CATALOG } from './catalog.js';
import { cellAt } from './events.js';
import { fleetLoaders } from './sql.js';

it('finds no hexagon for a position that is missing or off the globe', () => {
  for (const [lat, lon] of [
    [null, 12],
    [0, 0],
    [91, 0],
    [-90.1, 0],
    [57, 181],
    [Number.NaN, 12],
    [57, Number.POSITIVE_INFINITY],
  ])
    expect(cellAt(lat, lon, 9)).toBeUndefined();
  for (const [lat, lon] of [
    [57.7, 11.97],
    [0, 12],
    [-90, -180],
  ])
    expect(cellAt(lat, lon, 9)).toBeTypeOf('string');
});

describe('the address of a place', () => {
  const looked: unknown[] = [];
  const reports = createReports({
    catalog: FLEET_CATALOG,
    loaders: fleetLoaders(
      async () => [
        { unitId: 'a', type: 'idle', at: Date.parse('2026-03-01T10:00Z'), lat: 57, lon: 12 },
      ],
      async (spots) => {
        looked.push(...spots);
        return spots.map(() => 'Main Street');
      },
      9,
    ),
    onDemand: { events: ['place'] },
    units: { list: async () => [{ id: 'a', name: 'Van A', attrs: {} }] },
    groupLevels: 2,
    mostBuckets: 20000,
    mostDays: 7320,
  });
  const memo = reports.newMemo();
  const run = async (asked: object) => {
    looked.length = 0;
    const parsed = reports.parseSpec({
      source: 'events',
      window: { from: '2026-03-01', to: '2026-03-01' },
      ...asked,
    });
    if ('error' in parsed) throw new Error(parsed.error);
    return (await reports.runSpec(parsed.spec, 'UTC', memo)).rows;
  };

  it('is not looked up for a question that does not read it', async () => {
    expect(await run({ columns: ['type', 'at'] })).toHaveLength(1);
    const aliased = {
      metrics: [{ field: 'events', agg: 'sum', as: 'place' }],
      sort: [{ by: 'place' }],
    };
    expect(await run({ ...aliased, columns: ['place'] })).toEqual([{ place: 1 }]);
    expect(looked).toEqual([]);
  });

  it('is looked up for one that shows, groups by or filters on the place', async () => {
    const [row] = await run({ columns: ['type', 'place'] });
    expect(row?.place).toMatch(/^Main Street · /);
    expect(looked).toEqual([{ lat: 57, lon: 12 }]);
    const events = [{ field: 'events', agg: 'sum' }];
    const [grouped] = await run({ groupBy: [{ field: 'place' }], metrics: events });
    expect(grouped?.place).toMatch(/^Main Street · /);
    const some = { any: [{ field: 'place', op: 'contains', value: 'Main' }] };
    expect(await run({ columns: ['type'], filter: [some] })).toHaveLength(1);
  });
});
